import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  Clipboard,
  Download,
  FileArchive,
  FileImage,
  FileText,
  LoaderCircle,
  Printer,
  X,
} from 'lucide-react'
import { offer, pricingUrlWithReturn, isBatchEditor } from '../config/pricing'
import { t } from '../i18n'
import pricing from '../data/pricing.json'
import { trackEvent } from '../lib/analytics'
import { localize } from '../lib/copy'
import {
  FixedPageOverflowError,
  runExport,
  type ExportProgress,
} from '../lib/export'
import { suggestFilename } from '../lib/filename'
import { runPrint } from '../lib/print'
import {
  getConfiguredProFeatures,
  getProFeatureLabel,
  resolveEffectiveStyle,
} from '../lib/proFeatures'
import { useAppStore } from '../store'
import type { ExportFormat } from '../types'
import { useAccount } from './AccountProvider'
import { CleanExportControl } from './CleanExportControl'
import { Field, PixelField } from './Field'
import { Modal } from './Modal'
import { PdfBrand } from './PdfBrand'

const formatMeta: {
  id: ExportFormat
  icon: typeof FileImage
  label: string
}[] = [
  { id: 'png', icon: FileImage, label: 'PNG' },
  { id: 'jpeg', icon: FileImage, label: 'JPEG' },
  { id: 'webp', icon: FileImage, label: 'WebP' },
  { id: 'svg', icon: FileText, label: 'SVG' },
  { id: 'pdf', icon: FileText, label: 'PDF' },
  { id: 'print', icon: Printer, label: 'Print' },
  { id: 'clipboard', icon: Clipboard, label: 'Clipboard' },
  { id: 'split-zip', icon: FileArchive, label: 'ZIP parts' },
]

const waitForRepaint = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )

interface ExportDialogProps {
  source?: string
  surface: HTMLElement
  onClose: () => void
  onToast: (message: string, kind?: 'success' | 'error') => void
}

export function ExportDialog({
  source,
  surface,
  onClose,
  onToast,
}: ExportDialogProps) {
  const locale = useAppStore((state) => state.locale)
  const l = localize(locale)
  const markdown = useAppStore((state) => source ?? state.markdown)
  const themeId = useAppStore((state) => state.themeId)
  const freeThemeId = useAppStore((state) => state.freeThemeId)
  const freeRemoveWatermark = useAppStore(
    (state) => state.freeRemoveWatermark,
  )
  const proPreviewSuppressed = useAppStore(
    (state) => state.proPreviewSuppressed,
  )
  const setProPreviewSuppressed = useAppStore(
    (state) => state.setProPreviewSuppressed,
  )
  const canvas = useAppStore((state) => state.canvas)
  const config = useAppStore((state) => state.export)
  const signature = useAppStore((s) => s.signature)
  const updateExport = useAppStore((state) => state.updateExport)
  const { access, pro, loading } = useAccount()
  const filenameInitialized = useRef(false)
  const abortControllerRef = useRef<AbortController | null>(null)
  const [exporting, setExporting] = useState(false)
  const [progress, setProgress] = useState<ExportProgress>()
  const [optimizeLongPdf, setOptimizeLongPdf] = useState(true)
  const [preservePrintBackground, setPreservePrintBackground] = useState(false)
  const [completedFingerprint, setCompletedFingerprint] = useState<string>()

  const activeProFeatures =
    !pro && !proPreviewSuppressed
      ? getConfiguredProFeatures(
          { themeId, canvas, signature, export: config },
          { format: config.format, preservePrintBackground },
        )
      : []
  const blockedByPro = activeProFeatures.length > 0

  const effectiveStyle = resolveEffectiveStyle(
    {
      themeId,
      freeThemeId,
      freeRemoveWatermark,
      proPreviewSuppressed,
      canvas,
      signature,
      export: config,
    },
    pro,
  )

  const buildEffectiveConfig = (freeFallback = false) => {
    const resolved = freeFallback
      ? resolveEffectiveStyle(
          {
            themeId,
            freeThemeId,
            freeRemoveWatermark,
            proPreviewSuppressed: true,
            canvas,
            signature,
            export: config,
          },
          false,
        )
      : effectiveStyle
    return {
      ...config,
      removeWatermark: resolved.hideSignature,
      pdfCover: !freeFallback && pro && Boolean(config.pdfCover),
      pdfHeaderStyle:
        !freeFallback && pro ? config.pdfHeaderStyle : undefined,
    }
  }

  const effectiveConfig = buildEffectiveConfig(false)
  const cleanExportEnabled = effectiveConfig.removeWatermark
  const exportFingerprint = JSON.stringify([
    effectiveConfig,
    markdown,
    signature,
  ])
  const done = completedFingerprint === exportFingerprint
  const plan = access?.plan
  const paused = access && (access.salesPaused || !plan)
  const { currency, price } = offer(plan?.price)

  useEffect(() => {
    if (filenameInitialized.current) return
    filenameInitialized.current = true
    if (
      !config.filename.trim() ||
      config.filename === 'md2img' ||
      config.filename === 'markgleam'
    ) {
      updateExport({ filename: suggestFilename(markdown) })
    }
  }, [config.filename, markdown, updateExport])

  useEffect(
    () => () => {
      abortControllerRef.current?.abort()
    },
    [],
  )

  const changeExport = (patch: Parameters<typeof updateExport>[0]) => {
    updateExport(patch)
  }

  const handleExport = async (freeFallback = false) => {
    const controller = new AbortController()
    abortControllerRef.current = controller
    setExporting(true)
    setProgress(undefined)
    setCompletedFingerprint(undefined)
    try {
      if (freeFallback) {
        setProPreviewSuppressed(true)
        await waitForRepaint()
      }
      const runConfig = buildEffectiveConfig(freeFallback)
      const isClean = runConfig.removeWatermark
      if (config.format === 'print') {
        await runPrint(surface, runConfig, {
          preserveBackground: preservePrintBackground,
        })
        trackEvent('export_completed', {
          requested_format: 'print',
          delivered_format: 'print',
          scale: 1,
          parts: 1,
          clean_export: isClean,
        })
        if (runConfig.removeWatermark) {
          trackEvent('clean_export_completed', {
            source: 'export',
            format: runConfig.format,
          })
        }
        onToast(t(locale, 'printDialogOpened'))
        return
      }

      const result = await runExport(surface, runConfig, {
        signal: controller.signal,
        onProgress: setProgress,
        optimizeLongPdf,
      })
      trackEvent('export_completed', {
        requested_format: config.format,
        delivered_format: result.format,
        scale: config.scale,
        parts: result.parts ?? 1,
        clean_export: isClean,
      })
      if (runConfig.removeWatermark) {
        trackEvent('clean_export_completed', {
          source: 'export',
          format: runConfig.format,
        })
      }
      if (!freeFallback) {
        setCompletedFingerprint(exportFingerprint)
      }
      if (config.format === 'clipboard' && result.format === 'png') {
        onToast(t(locale, 'copyFallback'))
      } else {
        onToast(
          `${t(locale, 'exportSuccess')} · ${result.filename}${
            result.parts && result.parts > 1 ? ` (${result.parts})` : ''
          }`,
          'success',
        )
      }
    } catch (error) {
      if (controller.signal.aborted) return
      console.error(error)
      onToast(
        t(
          locale,
          error instanceof FixedPageOverflowError
            ? 'oversizedContent'
            : 'exportFailed',
        ),
        'error',
      )
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
      }
      setExporting(false)
      setProgress(undefined)
    }
  }

  const cancelExport = () => {
    abortControllerRef.current?.abort()
  }

  const progressPercent = progress
    ? Math.round((progress.completed / Math.max(1, progress.total)) * 100)
    : 0

  return (
    <Modal
      title={t(locale, 'export')}
      onClose={onClose}
      closeLabel={t(locale, 'close')}
      wide
      stableHeight
    >
      <div className="export-dialog-grid">
        <section>
          <div className="section-heading">{t(locale, 'exportFormat')}</div>
          <div className="export-format-list">
            {formatMeta.map(({ id, icon: Icon, label }) => {
              const optionLabel =
                id === 'clipboard'
                  ? t(locale, 'copyImage')
                  : id === 'split-zip'
                    ? locale === 'zh-CN'
                      ? '长图分片 ZIP'
                      : locale === 'ja'
                        ? '縦長画像の分割 ZIP'
                        : 'Sliced ZIP'
                    : id === 'pdf'
                      ? t(locale, 'visualPdf')
                      : id === 'print'
                        ? t(locale, 'printPdf')
                        : label
              const optionSummary =
                id === 'pdf'
                  ? t(locale, 'visualPdfSummary')
                  : id === 'print'
                    ? t(locale, 'printPdfSummary')
                    : undefined

              return (
                <button
                  key={id}
                  type="button"
                  data-format={id}
                  aria-pressed={config.format === id}
                  className={config.format === id ? 'active' : ''}
                  onClick={() => changeExport({ format: id })}
                >
                  <Icon size={18} />
                  <span className="export-format-copy">
                    <span>{optionLabel}</span>
                    {optionSummary && <small>{optionSummary}</small>}
                  </span>
                  {config.format === id && <CheckCircle2 size={16} />}
                </button>
              )
            })}
          </div>
        </section>

        <section className="export-options">
          <CleanExportControl />
          <Field label={t(locale, 'filename')}>
            <input
              type="text"
              value={config.filename}
              onChange={(event) =>
                changeExport({ filename: event.target.value })
              }
            />
          </Field>
          {config.format !== 'print' && (
            <Field label={t(locale, 'scale')} value={`${config.scale}×`}>
              <div className="segmented">
                {[1, 2, 3].map((scale) => (
                  <button
                    key={scale}
                    type="button"
                    className={config.scale === scale ? 'active' : ''}
                    onClick={() => changeExport({ scale: scale as 1 | 2 | 3 })}
                  >
                    {scale}×
                  </button>
                ))}
              </div>
            </Field>
          )}
          {['jpeg', 'webp', 'pdf'].includes(config.format) && (
            <Field
              label={t(locale, 'quality')}
              value={`${Math.round(config.quality * 100)}%`}
            >
              <input
                type="range"
                min="0.5"
                max="1"
                step="0.01"
                value={config.quality}
                onChange={(event) =>
                  changeExport({ quality: Number(event.target.value) })
                }
              />
            </Field>
          )}
          {['pdf', 'print'].includes(config.format) && (
            <>
              <div className="section-heading">
                {t(
                  locale,
                  config.format === 'print' ? 'printSettings' : 'pdfSettings',
                )}
              </div>
              <Field label={t(locale, 'paper')}>
                <select
                  value={config.pdfSize}
                  onChange={(event) =>
                    changeExport({
                      pdfSize: event.target.value as 'a4' | 'letter',
                    })
                  }
                >
                  <option value="a4">A4</option>
                  <option value="letter">Letter</option>
                </select>
              </Field>
              <Field label={t(locale, 'orientation')}>
                <div className="segmented">
                  {(['portrait', 'landscape'] as const).map((orientation) => (
                    <button
                      key={orientation}
                      type="button"
                      className={
                        config.pdfOrientation === orientation ? 'active' : ''
                      }
                      onClick={() =>
                        changeExport({ pdfOrientation: orientation })
                      }
                    >
                      {t(locale, orientation)}
                    </button>
                  ))}
                </div>
              </Field>
              <Field
                label={t(locale, 'margin')}
                value={`${config.pdfMargin}mm`}
              >
                <input
                  type="range"
                  min="0"
                  max="30"
                  value={config.pdfMargin}
                  onChange={(event) =>
                    changeExport({ pdfMargin: Number(event.target.value) })
                  }
                />
              </Field>
              {config.format === 'pdf' ? (
                <>
                  <PdfBrand />
                  <Field label={t(locale, 'pdfHeader')}>
                    <input
                      type="text"
                      value={config.pdfHeader}
                      placeholder={
                        locale === 'zh-CN'
                          ? '可留空'
                          : locale === 'ja'
                            ? '任意'
                            : 'Optional'
                      }
                      onChange={(event) =>
                        changeExport({ pdfHeader: event.target.value })
                      }
                    />
                  </Field>
                  <Field label={t(locale, 'pdfFooter')}>
                    <input
                      type="text"
                      value={config.pdfFooter}
                      placeholder={
                        locale === 'zh-CN'
                          ? '可留空'
                          : locale === 'ja'
                            ? '任意'
                            : 'Optional'
                      }
                      onChange={(event) =>
                        changeExport({ pdfFooter: event.target.value })
                      }
                    />
                  </Field>
                  <label className="toggle-row pdf-optimization-toggle">
                    <span>{t(locale, 'pdfPageNumbers')}</span>
                    <input
                      type="checkbox"
                      checked={config.pdfPageNumbers}
                      onChange={(event) =>
                        changeExport({ pdfPageNumbers: event.target.checked })
                      }
                    />
                  </label>
                  <label className="toggle-row pdf-optimization-toggle">
                    <span>{t(locale, 'optimizeLongPdf')}</span>
                    <input
                      type="checkbox"
                      checked={optimizeLongPdf}
                      onChange={(event) =>
                        setOptimizeLongPdf(event.target.checked)
                      }
                    />
                  </label>
                  <p className="export-optimization-hint">
                    {t(locale, 'optimizeLongPdfHint')}
                  </p>
                </>
              ) : (
                <>
                  <label className="toggle-row pdf-optimization-toggle">
                    <span>{t(locale, 'preservePrintBackground')}</span>
                    <input
                      type="checkbox"
                      checked={preservePrintBackground}
                      onChange={(event) =>
                        setPreservePrintBackground(event.target.checked)
                      }
                    />
                  </label>
                  <p className="export-optimization-hint">
                    {t(locale, 'printHint')}
                  </p>
                </>
              )}
            </>
          )}
          {config.format === 'split-zip' && (
            <>
              <Field label={t(locale, 'splitMode')}>
                <div className="segmented">
                  {(['compact', 'fixed'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={config.splitMode === mode ? 'active' : ''}
                      aria-pressed={config.splitMode === mode}
                      onClick={() => changeExport({ splitMode: mode })}
                    >
                      {t(
                        locale,
                        mode === 'fixed' ? 'splitFixed' : 'splitCompact',
                      )}
                    </button>
                  ))}
                </div>
              </Field>
              <PixelField
                label={t(
                  locale,
                  config.splitMode === 'fixed' ? 'pageHeight' : 'splitHeight',
                )}
                value={config.splitHeight}
                min={640}
                max={7000}
                step={16}
                onChange={(splitHeight) => changeExport({ splitHeight })}
              />
              <p className="export-optimization-hint">
                {t(
                  locale,
                  config.splitMode === 'fixed'
                    ? 'splitFixedHint'
                    : 'splitCompactHint',
                )}
              </p>
              <p className="export-optimization-hint">
                {t(locale, 'manualPageBreakHint')}
              </p>
            </>
          )}

          <div className="export-summary" hidden={blockedByPro && !exporting}>
            <span>
              {t(locale, cleanExportEnabled ? 'exportHintClean' : 'exportHint')}
            </span>
            <b>{t(locale, 'localOnly')}</b>
            {progress && (
              <div
                className="export-progress"
                role="progressbar"
                aria-label={t(locale, 'exporting')}
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.completed}
              >
                <span>
                  {locale === 'zh-CN'
                    ? '页面进度'
                    : locale === 'ja'
                      ? 'ページ進捗'
                      : 'Page progress'}
                  <b>
                    {progress.completed} / {progress.total}
                  </b>
                </span>
                <i style={{ width: `${progressPercent}%` }} />
              </div>
            )}
          </div>
          {!blockedByPro && (
            <p className={`export-signature-notice ${cleanExportEnabled ? 'is-clean' : ''}`}>
              {t(locale, cleanExportEnabled ? 'exportNoSignatureNotice' : 'exportSignatureNotice')}
            </p>
          )}

          {blockedByPro && !exporting ? (
            <div className="pro-export-gate" role="region" aria-label="MarkGleam PRO">
              <p>
                {paused ? pricing.salesPaused[locale] : l(
                  '导出这些效果需要 PRO。免费导出会保留你的设置。',
                  'These effects require PRO to export. Free export keeps your settings.',
                  '以下の効果の書き出しには PRO が必要です。無料で書き出しても設定は残ります。',
                )}
              </p>
              <div className="pro-feature-chips">
                {activeProFeatures.map((id) => (
                  <span key={id}>{getProFeatureLabel(id, locale)}</span>
                ))}
              </div>
              {!paused && <a
                className="primary-button"
                href={pricingUrlWithReturn(locale, window.location.pathname)}
                target={isBatchEditor(location.pathname) ? '_blank' : undefined}
                rel="noopener"
              >
                {l(
                  '开通 PRO 永久版并导出',
                  'Upgrade to PRO & export',
                  'PRO にアップグレードして書き出す',
                )}
                {plan && (
                  <>
                    {' '}
                    · {currency} {price}
                  </>
                )}
              </a>}
              <button
                type="button"
                className="asset-button"
                disabled={loading}
                onClick={() => void handleExport(true)}
              >
                {l(
                  '暂隐 PRO 效果，免费导出',
                  'Export free style (keep PRO draft)',
                  'PRO 効果を隠して無料書き出し',
                )}
              </button>
            </div>
          ) : (
            <div className="export-action">
              <button
                aria-disabled={loading && !exporting}
                aria-busy={loading && !exporting}
                className={`primary-button export-now ${exporting ? 'is-cancel' : ''}`}
                type="button"
                onClick={() => {
                  if (exporting) cancelExport()
                  else if (!loading) void handleExport(false)
                }}
              >
                {exporting ? (
                  <>
                    {progress ? (
                      <X size={18} />
                    ) : (
                      <LoaderCircle className="spin" size={18} />
                    )}
                    {t(locale, 'cancelExport')}
                  </>
                ) : done ? (
                  <>
                    <CheckCircle2 size={18} />
                    {t(locale, 'exportSuccess')}
                  </>
                ) : (
                  <>
                    {config.format === 'print' ? (
                      <Printer size={18} />
                    ) : (
                      <Download size={18} />
                    )}
                    {config.format === 'clipboard'
                      ? t(locale, 'copyImage')
                      : config.format === 'print'
                        ? t(locale, 'printPdf')
                        : t(locale, 'download')}
                  </>
                )}
              </button>
            </div>
          )}
        </section>
      </div>
    </Modal>
  )
}

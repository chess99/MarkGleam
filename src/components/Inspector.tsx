import { ProBadge } from './ProBadge'
import { GradientPicker } from './GradientPicker'
import { PresetLibrary } from './PresetLibrary'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, ImagePlus, RotateCcw, Sparkles, Type, X } from 'lucide-react'
import { themes, isCreatorTheme } from '../data/themes'
import { fontPresets } from '../data/fonts'
import { localize } from '../lib/copy'
import { t } from '../i18n'
import { deleteAsset, saveAsset } from '../lib/assets'
import { resolveEffectiveStyle } from '../lib/proFeatures'
import { useAppStore } from '../store'
import type {
  CanvasPreset,
  ExportFormat,
  FontPresetId,
  InspectorTab,
  Locale,
  RouteDefaults,
  SignatureStyle,
  SignatureTone,
  ToastAction,
} from '../types'
import { BackgroundImageStudio } from './BackgroundImageStudio'
import { CleanExportControl } from './CleanExportControl'
import { useAccount } from './AccountProvider'
import { Field, PixelField } from './Field'

const canvasPresets: {
  id: CanvasPreset
  width: number
  minHeight: number
  label:
    | 'auto'
    | 'square'
    | 'ratio34'
    | 'xiaohongshu'
    | 'social'
    | 'xCard'
    | 'linkedin'
    | 'wechatHeader'
    | 'custom'
}[] = [
  { id: 'auto', width: 1080, minHeight: 720, label: 'auto' },
  { id: 'square', width: 1080, minHeight: 1080, label: 'square' },
  { id: 'portrait', width: 1080, minHeight: 1440, label: 'ratio34' },
  { id: 'xiaohongshu', width: 1080, minHeight: 1440, label: 'xiaohongshu' },
  { id: 'social', width: 1200, minHeight: 630, label: 'social' },
  { id: 'x', width: 1600, minHeight: 900, label: 'xCard' },
  { id: 'linkedin', width: 1200, minHeight: 627, label: 'linkedin' },
  { id: 'wechat', width: 900, minHeight: 383, label: 'wechatHeader' },
  { id: 'custom', width: 1080, minHeight: 720, label: 'custom' },
]

const formats: ExportFormat[] = [
  'png',
  'jpeg',
  'webp',
  'svg',
  'pdf',
  'print',
  'clipboard',
  'split-zip',
]

const patchDiffers = <Value extends object>(
  current: Value,
  patch?: Partial<Value>,
) =>
  patch
    ? Object.entries(patch).some(
        ([key, value]) => (current as Record<string, unknown>)[key] !== value,
      )
    : false

const formatToolMessage = (
  locale: Locale,
  key: 'restoreRecommendedSettings' | 'recommendedSettingsRestored',
  toolName: string,
) => t(locale, key).replace('{tool}', toolName)

const getRecommendationSummary = (
  locale: Locale,
  recommendation: RouteDefaults,
) => {
  const parts: string[] = []
  const canvas = recommendation.canvas
  const exportDefaults = recommendation.export

  if (canvas?.preset === 'a4') {
    parts.push('A4')
  } else if (canvas?.preset === 'auto') {
    parts.push(t(locale, 'auto'))
  } else if (canvas?.width && canvas.minHeight) {
    parts.push(`${canvas.width} × ${canvas.minHeight}px`)
  }

  if (exportDefaults?.format) {
    parts.push(
      exportDefaults.format === 'split-zip'
        ? 'ZIP'
        : exportDefaults.format.toUpperCase(),
    )
  }
  if (exportDefaults?.scale) parts.push(`${exportDefaults.scale}×`)
  if (exportDefaults?.splitMode) {
    parts.push(
      t(
        locale,
        exportDefaults.splitMode === 'fixed' ? 'splitFixed' : 'splitCompact',
      ),
    )
  }
  if (exportDefaults?.splitHeight) {
    parts.push(`${exportDefaults.splitHeight}px`)
  }

  return parts.join(' · ')
}

export function Inspector({
  onOpenExport,
  onToast,
  toolName,
}: {
  onOpenExport: () => void
  onToast: (
    message: string,
    kind?: 'success' | 'error',
    action?: ToastAction,
  ) => void
  toolName?: string
}) {
  const locale = useAppStore((state) => state.locale)
  const selectedTheme = useAppStore((state) => state.themeId)
  const freeThemeId = useAppStore((state) => state.freeThemeId)
  const freeRemoveWatermark = useAppStore((state) => state.freeRemoveWatermark)
  const proPreviewSuppressed = useAppStore(
    (state) => state.proPreviewSuppressed,
  )
  const canvas = useAppStore((state) => state.canvas)
  const signature = useAppStore((state) => state.signature)
  const exportConfig = useAppStore((state) => state.export)
  const { pro } = useAccount()
  const effective = resolveEffectiveStyle(
    {
      themeId: selectedTheme,
      freeThemeId,
      freeRemoveWatermark,
      proPreviewSuppressed,
      canvas,
      signature,
      export: exportConfig,
    },
    pro,
  )
  const themeId = effective.themeId
  const customCss = useAppStore((state) => state.customCss)
  const activeTab = useAppStore((state) => state.inspectorTab)
  const toolRecommendation = useAppStore((state) =>
    state.routeDefaultsSnapshot?.toolId === state.toolId
      ? state.routeDefaultsSnapshot.defaults
      : undefined,
  )
  const setThemeId = useAppStore((state) => state.setThemeId)
  const updateCanvas = useAppStore((state) => state.updateCanvas)
  const updateSignature = useAppStore((state) => state.updateSignature)
  const updateExport = useAppStore((state) => state.updateExport)
  const setCustomCss = useAppStore((state) => state.setCustomCss)
  const setInspectorTab = useAppStore((state) => state.setInspectorTab)
  const restoreToolRecommendations = useAppStore(
    (state) => state.restoreToolRecommendations,
  )
  const resetAllSettings = useAppStore((state) => state.resetAllSettings)
  const undoSettingsReset = useAppStore((state) => state.undoSettingsReset)
  const backgroundInputRef = useRef<HTMLInputElement>(null)
  const fontInputRef = useRef<HTMLInputElement>(null)
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(customCss))
  const recommendationDirty = Boolean(
    toolRecommendation &&
    (patchDiffers(canvas, toolRecommendation.canvas) ||
      patchDiffers(exportConfig, toolRecommendation.export)),
  )
  const cleanExportEnabled = effective.hideSignature

  const undoAction = (token: number): ToastAction => ({
    label: t(locale, 'undo'),
    resetToken: token,
    onClick: () => {
      if (undoSettingsReset(token)) {
        onToast(t(locale, 'resetUndone'))
      }
    },
  })

  const handleRestoreRecommendation = () => {
    if (!toolName) return
    const token = restoreToolRecommendations()
    if (token === undefined) return
    onToast(
      formatToolMessage(locale, 'recommendedSettingsRestored', toolName),
      'success',
      undoAction(token),
    )
  }

  const handleResetAll = () => {
    const token = resetAllSettings()
    onToast(t(locale, 'allSettingsReset'), 'success', undoAction(token))
  }

  const panelId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const scrollPositions = useRef<Partial<Record<InspectorTab, number>>>({})
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = scrollPositions.current[activeTab] ?? 0
  }, [activeTab])

  const tabs: { id: InspectorTab; label: string }[] = [
    { id: 'theme', label: t(locale, 'theme') },
    { id: 'canvas', label: t(locale, 'canvas') },
    { id: 'export', label: t(locale, 'format') },
  ]

  const removeAsset = async (
    key: 'backgroundAssetId' | 'customFontAssetId',
    id?: string,
  ) => {
    if (id) await deleteAsset(id)
    updateCanvas({ [key]: undefined })
  }

  return (
    <aside className="pane inspector-pane" aria-label={t(locale, 'settings')}>
      <div className="inspector-tabs" role="tablist">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${panelId}-${tab.id}`}
            aria-controls={panelId}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onKeyDown={(event) => {
              let next
              if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
              else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length
              else if (event.key === 'Home') next = 0
              else if (event.key === 'End') next = tabs.length - 1
              else return
              event.preventDefault()
              setInspectorTab(tabs[next].id)
              document.getElementById(`${panelId}-${tabs[next].id}`)?.focus({ preventScroll: true })
            }}
            aria-selected={activeTab === tab.id}
            className={activeTab === tab.id ? 'active' : ''}
            onClick={() => setInspectorTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div
        className="inspector-scroll"
        role="tabpanel"
        id={panelId}
        aria-labelledby={`${panelId}-${activeTab}`}
        ref={panel}
        onScroll={(event) => {
          scrollPositions.current[activeTab] = event.currentTarget.scrollTop
        }}
      >
        {toolRecommendation && toolName && (
          <section
            className="tool-recommendation-card"
            data-testid="tool-recommendation-card"
          >
            <div className="tool-recommendation-title">
              <span aria-hidden="true">
                <Sparkles size={15} />
              </span>
              <strong>{t(locale, 'recommendedSettings')}</strong>
            </div>
            <p className="tool-recommendation-summary">
              {getRecommendationSummary(locale, toolRecommendation)}
            </p>
            <p className="tool-recommendation-hint">
              {t(locale, 'recommendedSettingsHint')}
            </p>
            <button
              type="button"
              disabled={!recommendationDirty}
              onClick={handleRestoreRecommendation}
            >
              <RotateCcw size={14} />
              {recommendationDirty
                ? formatToolMessage(
                    locale,
                    'restoreRecommendedSettings',
                    toolName,
                  )
                : t(locale, 'recommendedSettingsApplied')}
            </button>
          </section>
        )}
        {activeTab === 'theme' && (
          <>
            <PresetLibrary onToast={onToast} />
            <section className="control-section">
              <div className="section-heading">{t(locale, 'themePreset')}</div>
              <div className="theme-grid">
                {themes.map((theme) => (
                  <button
                    key={theme.id}
                    aria-label={theme.name[locale]}
                    type="button"
                    className={`theme-card ${themeId === theme.id ? 'active' : ''}`}
                    aria-pressed={themeId === theme.id}
                    onClick={() => setThemeId(theme.id)}
                  >
                    <span
                      className="theme-swatch"
                      style={{
                        background: theme.preview[0],
                        color: theme.preview[1],
                        borderColor: theme.border,
                      }}
                    >
                      <b style={{ fontFamily: theme.headingFont }}>Aa</b>
                      <i style={{ background: theme.preview[1] }} />
                      <i style={{ background: theme.preview[2] }} />
                    </span>
                    <span>{theme.name[locale]}</span>
                    {isCreatorTheme(theme.id) && !pro && (
                      <ProBadge locale={locale} />
                    )}
                    {themeId === theme.id && (
                      <span className="theme-check">
                        <Check size={12} />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </section>

            <section className="control-section">
              <div className="section-heading">{t(locale, 'fontSize')}</div>
              <Field label={localize(locale)('字体搭配', 'Font pairing', 'フォント')}>
                <select
                  value={canvas.fontPreset ?? 'theme'}
                  onChange={(event) =>
                    updateCanvas({
                      fontPreset: event.target.value as FontPresetId,
                    })
                  }
                >
                  {fontPresets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name[locale]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label={t(locale, 'fontSize')}
                value={`${canvas.fontSize}px`}
              >
                <input
                  type="range"
                  min="18"
                  max="42"
                  value={canvas.fontSize}
                  onChange={(event) =>
                    updateCanvas({ fontSize: Number(event.target.value) })
                  }
                />
              </Field>
              <Field
                label={t(locale, 'lineHeight')}
                value={canvas.lineHeight.toFixed(2)}
              >
                <input
                  type="range"
                  min="1.2"
                  max="2.2"
                  step="0.05"
                  value={canvas.lineHeight}
                  onChange={(event) =>
                    updateCanvas({ lineHeight: Number(event.target.value) })
                  }
                />
              </Field>
              <button
                className="asset-button"
                type="button"
                onClick={() => fontInputRef.current?.click()}
              >
                <Type size={16} />
                {t(locale, 'customFont')}
              </button>
              {canvas.customFontAssetId && (
                <button
                  type="button"
                  className="remove-asset"
                  onClick={() =>
                    void removeAsset(
                      'customFontAssetId',
                      canvas.customFontAssetId,
                    )
                  }
                >
                  <X size={13} /> {t(locale, 'remove')}
                </button>
              )}
            </section>
          </>
        )}

        {activeTab === 'canvas' && (
          <>
            <section className="control-section">
              <div className="section-heading">{t(locale, 'canvasPreset')}</div>
              <div className="preset-grid">
                {canvasPresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={canvas.preset === preset.id ? 'active' : ''}
                    onClick={() =>
                      updateCanvas({
                        preset: preset.id,
                        width: preset.width,
                        minHeight: preset.minHeight,
                      })
                    }
                  >
                    <span
                      className={`preset-shape preset-${preset.id}`}
                      aria-hidden="true"
                    />
                    <span>{t(locale, preset.label)}</span>
                  </button>
                ))}
              </div>
              <p className="preset-hint">{t(locale, 'canvasPresetHint')}</p>
              {canvas.preset === 'xiaohongshu' && (
                <p className="preset-hint preset-hint-platform">
                  {t(locale, 'xiaohongshuCanvasHint')}
                </p>
              )}
            </section>

            <section className="control-section control-stack">
              <PixelField
                label={t(locale, 'width')}
                value={canvas.width}
                min={320}
                max={2400}
                onChange={(width) => updateCanvas({ preset: 'custom', width })}
              />
              <PixelField
                label={t(locale, 'minHeight')}
                value={canvas.minHeight}
                min={320}
                max={6000}
                onChange={(minHeight) => updateCanvas({ preset: 'custom', minHeight })}
              />
              <Field
                label={t(locale, 'padding')}
                value={`${canvas.paddingX}px`}
              >
                <input
                  type="range"
                  min="24"
                  max="160"
                  value={canvas.paddingX}
                  onChange={(event) =>
                    updateCanvas({
                      paddingX: Number(event.target.value),
                      paddingY: Number(event.target.value),
                    })
                  }
                />
              </Field>
              <Field
                label={t(locale, 'radius')}
                value={`${canvas.cornerRadius}px`}
              >
                <input
                  type="range"
                  min="0"
                  max="48"
                  value={canvas.cornerRadius}
                  onChange={(event) =>
                    updateCanvas({ cornerRadius: Number(event.target.value) })
                  }
                />
              </Field>
              <label className="toggle-row">
                <span>{t(locale, 'shadow')}</span>
                <input
                  type="checkbox"
                  checked={canvas.shadow}
                  onChange={(event) =>
                    updateCanvas({ shadow: event.target.checked })
                  }
                />
              </label>
              <label className="toggle-row">
                <span>{t(locale, 'transparent')}</span>
                <input
                  type="checkbox"
                  checked={canvas.transparent}
                  onChange={(event) =>
                    updateCanvas({ transparent: event.target.checked })
                  }
                />
              </label>
              <GradientPicker />
              <Field label={t(locale, 'background')}>
                <input
                  className="color-input"
                  type="color"
                  value={effective.backgroundColor}
                  disabled={canvas.transparent}
                  onChange={(event) =>
                    updateCanvas({
                      backgroundColor: event.target.value,
                      ...(effective.allowPro ? { gradient: undefined } : {}),
                    })
                  }
                />
              </Field>
              <button
                className="asset-button"
                type="button"
                disabled={canvas.transparent}
                onClick={() => backgroundInputRef.current?.click()}
              >
                <ImagePlus size={16} />
                {t(locale, 'backgroundImage')}
              </button>
              {canvas.backgroundAssetId && (
                <>
                  <button
                    type="button"
                    className="remove-asset"
                    onClick={() =>
                      void removeAsset(
                        'backgroundAssetId',
                        canvas.backgroundAssetId,
                      )
                    }
                  >
                    <X size={13} /> {t(locale, 'remove')}
                  </button>
                  <BackgroundImageStudio />
                </>
              )}
            </section>

            <section className="control-section signature-controls">
              <CleanExportControl />
              {!cleanExportEnabled && (
                <>
                  <p className="signature-hint">{t(locale, 'signatureHint')}</p>
                  <div className="signature-style-grid">
                    {(
                      [
                        ['minimal', 'signatureMinimal'],
                        ['camera', 'signatureCamera'],
                        ['stamp', 'signatureStamp'],
                      ] as const
                    ).map(([style, label]) => (
                      <button
                        key={style}
                        type="button"
                        className={signature.style === style ? 'active' : ''}
                        aria-pressed={signature.style === style}
                        onClick={() =>
                          updateSignature({ style: style as SignatureStyle })
                        }
                      >
                        {t(locale, label)}
                      </button>
                    ))}
                  </div>
                  <Field label={t(locale, 'signatureTone')}>
                    <div className="segmented">
                      {(
                        [
                          ['subtle', 'signatureSubtle'],
                          ['solid', 'signatureSolid'],
                        ] as const
                      ).map(([tone, label]) => (
                        <button
                          key={tone}
                          type="button"
                          className={signature.tone === tone ? 'active' : ''}
                          aria-pressed={signature.tone === tone}
                          onClick={() =>
                            updateSignature({ tone: tone as SignatureTone })
                          }
                        >
                          {t(locale, label)}
                        </button>
                      ))}
                    </div>
                  </Field>
                </>
              )}
            </section>

            <section className="control-section">
              <button
                className="advanced-trigger"
                type="button"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((open) => !open)}
              >
                <span>{t(locale, 'advanced')}</span>
                <span>{advancedOpen ? '−' : '+'}</span>
              </button>
              {advancedOpen && (
                <Field label={t(locale, 'customCss')}>
                  <textarea
                    className="css-editor"
                    value={customCss}
                    spellCheck={false}
                    placeholder={`h1 {\n  letter-spacing: .02em;\n}`}
                    onChange={(event) => setCustomCss(event.target.value)}
                  />
                </Field>
              )}
            </section>
          </>
        )}

        {activeTab === 'export' && (
          <>
            <section className="control-section">
              <div className="section-heading">{t(locale, 'exportFormat')}</div>
              <div className="format-grid">
                {formats.map((format) => (
                  <button
                    key={format}
                    type="button"
                    className={exportConfig.format === format ? 'active' : ''}
                    onClick={() => updateExport({ format })}
                  >
                    {format === 'split-zip'
                      ? 'ZIP'
                      : format === 'print'
                        ? locale === 'zh-CN'
                          ? '打印'
                          : locale === 'ja'
                            ? '印刷'
                            : 'Print'
                        : format === 'clipboard'
                          ? locale === 'zh-CN'
                            ? '复制'
                            : locale === 'ja'
                              ? 'コピー'
                              : 'Copy'
                          : format.toUpperCase()}
                  </button>
                ))}
              </div>
            </section>
            <section className="control-section control-stack">
              <Field
                label={t(locale, 'scale')}
                value={`${exportConfig.scale}×`}
              >
                <div className="segmented">
                  {[1, 2, 3].map((scale) => (
                    <button
                      key={scale}
                      type="button"
                      className={exportConfig.scale === scale ? 'active' : ''}
                      onClick={() =>
                        updateExport({ scale: scale as 1 | 2 | 3 })
                      }
                    >
                      {scale}×
                    </button>
                  ))}
                </div>
              </Field>
              <Field
                label={t(locale, 'quality')}
                value={`${Math.round(exportConfig.quality * 100)}%`}
              >
                <input
                  type="range"
                  min="0.5"
                  max="1"
                  step="0.01"
                  value={exportConfig.quality}
                  onChange={(event) =>
                    updateExport({ quality: Number(event.target.value) })
                  }
                />
              </Field>
              <Field label={t(locale, 'filename')}>
                <input
                  type="text"
                  value={exportConfig.filename}
                  onChange={(event) =>
                    updateExport({ filename: event.target.value })
                  }
                />
              </Field>
              {exportConfig.format === 'split-zip' && (
                <>
                  <Field label={t(locale, 'splitMode')}>
                    <div className="segmented">
                      {(['compact', 'fixed'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          className={
                            exportConfig.splitMode === mode ? 'active' : ''
                          }
                          aria-pressed={exportConfig.splitMode === mode}
                          onClick={() => updateExport({ splitMode: mode })}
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
                      exportConfig.splitMode === 'fixed'
                        ? 'pageHeight'
                        : 'splitHeight',
                    )}
                    value={exportConfig.splitHeight}
                    min={640}
                    max={7000}
                    step={16}
                    onChange={(splitHeight) => updateExport({ splitHeight })}
                  />
                  <p className="export-optimization-hint">
                    {t(
                      locale,
                      exportConfig.splitMode === 'fixed'
                        ? 'splitFixedHint'
                        : 'splitCompactHint',
                    )}
                  </p>
                  <p className="export-optimization-hint">
                    {t(locale, 'manualPageBreakHint')}
                  </p>
                </>
              )}
            </section>
            <button
              className="primary-button full-width"
              type="button"
              onClick={onOpenExport}
            >
              {t(locale, 'export')}
            </button>
            <p className="export-note">{t(locale, 'exportHint')}</p>
          </>
        )}
      </div>

      <footer className="inspector-footer">
        <button
          className="reset-all-settings"
          type="button"
          onClick={handleResetAll}
        >
          <RotateCcw size={14} />
          {t(locale, 'resetAllSettings')}
        </button>
        <p>{t(locale, 'resetKeepsContent')}</p>
      </footer>

      <input
        ref={backgroundInputRef}
        hidden
        type="file"
        accept="image/*"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) {
            void saveAsset(file, 'image')
              .then((asset) =>
                updateCanvas({
                  backgroundAssetId: asset.id,
                }),
              )
              .catch((error) => {
                console.error(error)
                onToast(t(locale, 'importFailed'), 'error')
              })
          }
          event.target.value = ''
        }}
      />
      <input
        ref={fontInputRef}
        hidden
        type="file"
        accept=".woff,.woff2,.ttf,.otf,font/*"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) {
            void saveAsset(file, 'font')
              .then((asset) => updateCanvas({ customFontAssetId: asset.id }))
              .catch((error) => {
                console.error(error)
                onToast(t(locale, 'importFailed'), 'error')
              })
          }
          event.target.value = ''
        }}
      />
    </aside>
  )
}

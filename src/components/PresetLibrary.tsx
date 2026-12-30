import { useEffect, useRef, useState } from 'react'
import { Cloud, Download, Layers, Trash2, Upload } from 'lucide-react'
import { getTheme, isCreatorTheme } from '../data/themes'
import { t } from '../i18n'
import { RequestError } from '../lib/account'
import {
  applyCloudPreset,
  captureCloudPreset,
  deleteCloudPreset,
  exportCloudPresetAsJson,
  fetchCloudPresets,
  PresetImageError,
  type CloudPresetItem,
  type CloudPresetListResponse,
} from '../lib/cloudPresets'
import { localize } from '../lib/copy'
import { sanitizeFilename } from '../lib/css'
import { downloadBlob } from '../lib/download'
import {
  applyPreset,
  capturePreset,
  listPresets,
  maxPresetSize,
  presetSchema,
  removePreset,
  storePreset,
  type SavedPreset,
} from '../lib/presets'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { Modal } from './Modal'
import { ProBadge } from './ProBadge'
import { ProDialog } from './ProDialog'

const formatMb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1) + ' MB'
type Entry = CloudPresetItem | SavedPreset
type Props = { onToast: (message: string, kind?: 'success' | 'error') => void }

export function PresetLibrary(props: Props) {
  const { user } = useAccount()
  // 会话切换时立即移除上一账号的列表、确认框和未完成操作。
  return <Library key={user?.id} {...props} />
}

function Library({ onToast }: Props) {
  const locale = useAppStore((s) => s.locale)
  const needsImages = useAppStore((s) =>
    Boolean(
      (!s.canvas.transparent && s.canvas.backgroundAssetId) ||
      (s.signature.custom && !s.export.removeWatermark && s.signature.avatar),
    ),
  )
  const { user, pro, loading } = useAccount()
  const ownerId = user?.id
  const l = localize(locale)
  const title = l('我的预设', 'My presets', 'マイプリセット')
  const [cloud, setCloud] = useState<CloudPresetListResponse | null>()
  const [localItems, setLocalItems] = useState<SavedPreset[]>([])
  const [revision, refresh] = useState(0)
  const [open, setOpen] = useState(false)
  const [upgrade, setUpgrade] = useState(false)
  const [name, setName] = useState('')
  const [confirming, setConfirming] = useState<{ item: Entry; action: 'remove' | 'replace' }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const active = useRef(true)

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void listPresets()
      .then((items) => {
        if (!signal.aborted) setLocalItems(items)
      })
      .catch(() => {
        if (!signal.aborted) setLocalItems([])
      })
    if (ownerId) {
      void fetchCloudPresets(signal)
        .then((result) => {
          if (!signal.aborted) setCloud(result.ownerId === ownerId ? result : null)
        })
        .catch(() => {
          if (!signal.aborted) setCloud(null)
        })
    }
    return () => controller.abort()
  }, [ownerId, pro, revision])

  const run = async (action: () => Promise<void>, reload = false) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
      if (reload) refresh((n) => n + 1)
    } catch (reason) {
      const status = reason instanceof RequestError ? reason.status : 0
      if (status === 409 || status === 404) refresh((n) => n + 1)
      if (reason instanceof PresetImageError || status === 415 || status === 413) {
        setError(
          l(
            '图片未能保存，请检查素材或更换图片。',
            'Image not saved. Check the file or choose another image.',
            '画像を保存できません。別の画像をお試しください。',
          ),
        )
      } else if (status === 409) {
        setError(
          l(
            '云端内容已更改或空间已满，请核对列表和剩余额度。',
            'Check the updated list and remaining cloud storage.',
            '最新の一覧と空き容量をご確認ください。',
          ),
        )
      } else if (status === 429) {
        setError(
          l(
            '操作过于频繁，请稍后重试。',
            'Too many requests. Try again later.',
            '時間をおいて再度お試しください。',
          ),
        )
      } else {
        setError(
          l(
            '预设操作失败，请检查文件、存储空间和网络后重试。',
            'Check the file, available storage and connection, then try again.',
            'ファイル、空き容量、通信状況をご確認ください。',
          ),
        )
      }
    } finally {
      setBusy(false)
    }
  }

  const cloudItems = cloud?.items ?? []
  const items = [...cloudItems, ...localItems]
  const imageStorageMissing = needsImages && cloud?.hasImageStorage === false

  const apply = (item: Entry) =>
    run(async () => {
      const style = 'config' in item ? await applyCloudPreset(item) : await applyPreset(item)
      if (!active.current) return
      useAppStore.setState((s) => ({
        ...style,
        freeThemeId: isCreatorTheme(style.themeId) ? s.freeThemeId : style.themeId,
        freeRemoveWatermark: style.signature.custom
          ? s.freeRemoveWatermark
          : style.export.removeWatermark,
        export: {
          ...s.export,
          pdfCover: false,
          pdfHeaderStyle: 'line',
          ...style.export,
        },
        proPreviewSuppressed: false,
        pendingSettingsUndo: null,
      }))
      setOpen(false)
      onToast(l('已应用', 'Applied', '適用しました') + ' · ' + item.name)
    })

  const save = (toCloud: boolean, existing?: Entry) =>
    run(async () => {
      const state = useAppStore.getState()
      if (toCloud) {
        if (!cloud || !pro || !cloud.pro || cloud.ownerId !== ownerId) throw new Error('auth')
        await captureCloudPreset(
          name,
          state,
          cloud,
          existing && 'config' in existing ? existing : undefined,
        )
      } else {
        await storePreset(await capturePreset(name, state), existing?.id)
      }
      setName('')
    }, true)

  const startSave = (toCloud: boolean) => {
    if (toCloud && !pro) return setUpgrade(true)
    const existing = (toCloud ? cloudItems : localItems).find((item) => item.name === name.trim())
    if (existing) setConfirming({ item: existing, action: 'replace' })
    else void save(toCloud)
  }

  const download = (item: Entry) =>
    run(async () => {
      const json = 'config' in item ? await exportCloudPresetAsJson(item) : presetSchema.parse(item)
      if (!active.current) return
      const file = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' })
      downloadBlob(file, sanitizeFilename(item.name) + '.json')
    })

  return (
    <section className="preset-library">
      <button
        className="asset-button"
        onClick={() => {
          setOpen(true)
          refresh((n) => n + 1)
        }}
      >
        <Layers size={16} />
        {title}
      </button>
      {items.length > 0 && (
        <div className="quick-presets">
          {items.map((item) => (
            <button key={item.id} disabled={busy} onClick={() => void apply(item)}>
              <i
                style={{
                  background: getTheme('config' in item ? item.config.themeId : item.themeId).accent,
                }}
              />
              {item.name}
            </button>
          ))}
        </div>
      )}
      {error && !open && <small role="alert">{error}</small>}
      {open && (
        <Modal title={title} onClose={() => setOpen(false)} closeLabel={t(locale, 'close')}>
          <div className="preset-manager">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (name.trim()) startSave(false)
              }}
            >
              <input
                aria-label={l('预设名称', 'Preset name', 'プリセット名')}
                maxLength={48}
                placeholder={l('例如，公众号封面', 'e.g. Newsletter cover', '例：ニュースレター表紙')}
                value={name}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
              <button
                type="button"
                className={pro ? 'asset-button' : 'primary-button'}
                disabled={!name.trim() || busy}
                onClick={() => startSave(false)}
              >
                {l('保存在本机', 'Save locally', '端末に保存')}
              </button>
              <button
                type="button"
                className={pro ? 'primary-button' : 'asset-button'}
                disabled={
                  busy || loading || (pro && (!name.trim() || !cloud?.pro || imageStorageMissing))
                }
                onClick={() => startSave(true)}
              >
                {l('保存到云端', 'Save to cloud', 'クラウドに保存')}
                {!pro && <ProBadge locale={locale} />}
              </button>
            </form>
            <small>
              {l(
                '本机预设和导入的 JSON 仅保存在此浏览器。保存到云端会同步样式、署名、头像和背景图。正文、自定义字体与 CSS 不会上传。',
                'Local presets and JSON imports stay in this browser. Cloud saves sync styles, signature, logo and background. Documents, custom fonts and CSS stay local.',
                '端末のプリセットと読み込んだ JSON はこのブラウザに残ります。クラウド保存ではスタイル、署名、ロゴ、背景を同期します。本文、フォント、CSS は送信しません。',
              )}
            </small>
            {ownerId && (cloud === null || imageStorageMissing) && (
              <small role="alert">
                {imageStorageMissing
                  ? l(
                      '云端图片存储暂不可用，请先保存在本机。',
                      'Cloud image storage is unavailable. Save locally for now.',
                      '画像の同期ができません。端末に保存してください。',
                    )
                  : l(
                      '暂时无法读取云端预设。',
                      'Cloud presets are unavailable.',
                      'クラウドのプリセットを読み込めません。',
                    )}
                <button type="button" className="asset-button" onClick={() => refresh((n) => n + 1)}>
                  {l('重试', 'Retry', '再試行')}
                </button>
              </small>
            )}
            {cloud && (
              <div className="preset-quota" role="status">
                <Cloud size={14} aria-hidden="true" />
                <span>
                  {cloud.usage.presets}/{cloud.limits.maxPresets} {l('套', 'presets', '件')} ·{' '}
                  {cloud.usage.assets}/{cloud.limits.maxAssets} {l('张图', 'images', '枚')} ·{' '}
                  {formatMb(cloud.usage.bytes)} / {formatMb(cloud.limits.maxTotalBytes)}
                </span>
              </div>
            )}
            {error && <small role="alert">{error}</small>}
            {items.map((item) => {
              const style = 'config' in item ? item.config : item
              const theme = getTheme(style.themeId)
              return (
                <div className="preset-entry" key={item.id}>
                  <button disabled={busy} onClick={() => void apply(item)}>
                    <i style={{ background: theme.surface, color: theme.accent }}>Aa</i>
                    <span>
                      {item.name}
                      <small>
                        {'config' in item ? (
                          <Cloud size={11} aria-hidden="true" />
                        ) : (
                          l('本机', 'Local', 'ローカル')
                        )}
                        {theme.name[locale]} · {style.canvas.width} × {style.canvas.minHeight} ·{' '}
                        {style.export.format.toUpperCase()}
                      </small>
                    </span>
                  </button>
                  <button
                    className="icon-button"
                    aria-label={l('导出', 'Export', '書き出し') + ' ' + item.name}
                    disabled={busy}
                    onClick={() => void download(item)}
                  >
                    <Download size={16} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label={l('删除', 'Delete', '削除') + ' ' + item.name}
                    disabled={busy}
                    onClick={() => setConfirming({ item, action: 'remove' })}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )
            })}
            <button className="asset-button" disabled={busy} onClick={() => input.current?.click()}>
              <Upload size={16} />
              {l('导入 JSON 到本机', 'Import JSON locally', 'JSON を端末に読み込む')}
            </button>
            <input
              ref={input}
              hidden
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                void run(async () => {
                  if (file.size > maxPresetSize) throw new Error('size')
                  const preset = presetSchema.parse(JSON.parse(await file.text()))
                  let index = 1
                  let label = preset.name
                  while (items.some((item) => item.name === label)) {
                    label = preset.name.slice(0, 40) + ' (' + ++index + ')'
                  }
                  await storePreset({ ...preset, name: label })
                }, true)
              }}
            />
            {upgrade && <ProDialog onClose={() => setUpgrade(false)} />}
            {confirming && (
              <Modal
                compact
                closeLabel={t(locale, 'close')}
                onClose={() => setConfirming(undefined)}
                title={
                  confirming.action === 'remove'
                    ? l('删除预设？', 'Delete preset?', 'プリセットを削除しますか？')
                    : l('覆盖同名预设？', 'Replace preset?', '同名のプリセットを上書きしますか？')
                }
              >
                <div className="preset-confirm">
                  <strong>{confirming.item.name}</strong>
                  <button className="asset-button" onClick={() => setConfirming(undefined)}>
                    {l('取消', 'Cancel', 'キャンセル')}
                  </button>
                  <button
                    className="primary-button"
                    onClick={() => {
                      const { item, action } = confirming
                      setConfirming(undefined)
                      if (action === 'remove') {
                        void run(async () => {
                          if ('config' in item) await deleteCloudPreset(item)
                          else await removePreset(item.id)
                        }, true)
                      } else void save('config' in item, item)
                    }}
                  >
                    {confirming.action === 'remove'
                      ? l('删除', 'Delete', '削除')
                      : l('覆盖', 'Replace', '上書き')}
                  </button>
                </div>
              </Modal>
            )}
          </div>
        </Modal>
      )}
    </section>
  )
}

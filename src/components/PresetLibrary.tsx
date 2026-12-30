import { useCallback, useEffect, useRef, useState } from 'react'
import { Cloud, Download, Layers, Trash2, Upload } from 'lucide-react'
import { pricingUrlWithReturn } from '../config/pricing'
import { getTheme } from '../data/themes'
import { t } from '../i18n'
import {
  applyCloudPreset,
  captureCloudPreset,
  deleteCloudPreset,
  exportCloudPresetAsJson,
  fetchCloudPresets,
  importJsonToCloud,
  type CloudPresetItem,
  type CloudPresetListResponse,
} from '../lib/cloudPresets'
import { localize } from '../lib/copy'
import { sanitizeFilename } from '../lib/css'
import { downloadBlob } from '../lib/download'
import {
  applyPreset,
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

const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`

export function PresetLibrary({
  onToast,
}: {
  onToast: (message: string, kind?: 'success' | 'error') => void
}) {
  const locale = useAppStore((s) => s.locale)
  const { user, pro } = useAccount()
  const l = localize(locale)
  const title = l('我的预设', 'My presets', 'マイプリセット')

  const [cloud, setCloud] = useState<CloudPresetListResponse | null>(null)
  const [localItems, setLocalItems] = useState<SavedPreset[]>([])
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [confirming, setConfirming] = useState<{
    id: string
    name: string
    source: 'cloud' | 'local'
    action: 'remove' | 'replace'
  }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const reload = useCallback(async () => {
    const [nextCloud, nextLocal] = await Promise.all([
      user ? fetchCloudPresets().catch(() => null) : Promise.resolve(null),
      pro ? listPresets().catch(() => [] as SavedPreset[]) : Promise.resolve([] as SavedPreset[]),
    ])
    setCloud(nextCloud)
    setLocalItems(nextLocal)
  }, [pro, user])

  useEffect(() => {
    let active = true
    void Promise.all([
      user ? fetchCloudPresets().catch(() => null) : Promise.resolve(null),
      pro ? listPresets().catch(() => [] as SavedPreset[]) : Promise.resolve([] as SavedPreset[]),
    ]).then(([nextCloud, nextLocal]) => {
      if (!active) return
      setCloud(nextCloud)
      setLocalItems(nextLocal)
    })
    return () => {
      active = false
    }
  }, [pro, user])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(false)
    try {
      await action()
      await reload()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  const cloudItems = cloud?.items ?? []
  const hasAnyExisting = cloudItems.length > 0 || localItems.length > 0
  const canOpenManager = pro || hasAnyExisting

  const applyCloud = (item: CloudPresetItem) =>
    run(async () => {
      const style = await applyCloudPreset(item)
      useAppStore.setState((s) => ({
        ...style,
        export: { ...s.export, ...style.export },
        proPreviewSuppressed: false,
        pendingSettingsUndo: null,
      }))
      setOpen(false)
      onToast(l('已应用', 'Applied', '適用しました') + ' · ' + item.name)
    })

  const applyLocal = (item: SavedPreset) =>
    run(async () => {
      const style = await applyPreset(item)
      useAppStore.setState((s) => ({
        ...style,
        export: { ...s.export, ...style.export },
        proPreviewSuppressed: false,
        pendingSettingsUndo: null,
      }))
      setOpen(false)
      onToast(l('已应用', 'Applied', '適用しました') + ' · ' + item.name)
    })

  const save = (existingId?: string) =>
    run(async () => {
      const state = useAppStore.getState()
      if (user) {
        await captureCloudPreset(
          name,
          state,
          Boolean(cloud?.hasImageStorage),
          existingId,
        )
      } else {
        throw new Error('auth')
      }
      setName('')
    })

  const downloadCloud = (item: CloudPresetItem) =>
    run(async () => {
      const json = await exportCloudPresetAsJson(item)
      const file = new Blob([JSON.stringify(json, null, 2)], {
        type: 'application/json',
      })
      downloadBlob(file, sanitizeFilename(item.name) + '.json')
    })

  const downloadLocal = (item: SavedPreset) => {
    const file = new Blob([JSON.stringify(presetSchema.parse(item), null, 2)], {
      type: 'application/json',
    })
    downloadBlob(file, sanitizeFilename(item.name) + '.json')
  }

  return (
    <section className="preset-library">
      <button className="asset-button" onClick={() => setOpen(true)}>
        <Layers size={16} />
        {title}
        {!pro && <ProBadge locale={locale} />}
      </button>

      {hasAnyExisting && (
        <div className="quick-presets">
          {cloudItems.map((item) => (
            <button key={`c-${item.id}`} disabled={busy} onClick={() => void applyCloud(item)}>
              <i style={{ background: getTheme(item.config.themeId).accent }} />
              {item.name}
            </button>
          ))}
          {localItems.map((item) => (
            <button key={`l-${item.id}`} disabled={busy} onClick={() => void applyLocal(item)}>
              <i style={{ background: getTheme(item.themeId).accent }} />
              {item.name}
            </button>
          ))}
        </div>
      )}

      {error && !open && (
        <small role="alert">
          {l('预设读取失败', 'Could not load preset', '読み込めませんでした')}
        </small>
      )}

      {open &&
        (!canOpenManager ? (
          <ProDialog onClose={() => setOpen(false)} />
        ) : (
          <Modal title={title} onClose={() => setOpen(false)} closeLabel={t(locale, 'close')}>
            <div className="preset-manager">
              {pro ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const existing = cloudItems.find(
                      (item) => item.name === name.trim(),
                    )
                    if (existing) {
                      setConfirming({
                        id: existing.id,
                        name: existing.name,
                        source: 'cloud',
                        action: 'replace',
                      })
                    } else {
                      void save()
                    }
                  }}
                >
                  <input
                    aria-label={l('预设名称', 'Preset name', 'プリセット名')}
                    maxLength={48}
                    placeholder={l('例如，公众号封面', 'e.g. Newsletter cover', '例：ニュースレター表紙')}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <button className="primary-button" disabled={!name.trim() || busy}>
                    {l('保存到云端', 'Save to cloud', 'クラウドに保存')}
                  </button>
                </form>
              ) : (
                <a
                  className="primary-button"
                  href={pricingUrlWithReturn(locale, window.location.pathname)}
                >
                  {l('开通 PRO 保存新预设', 'Upgrade to save new presets', 'PRO で新規プリセットを保存')}
                </a>
              )}

              <small>
                {l(
                  '样式、品牌角标和背景图同步至账号云端（最多 20 套 / 15 MB），换设备自动可用；自定义字体、正文和自定义 CSS 仅保留在本机。',
                  'Styles, brand signature and preset images sync to your account (up to 20 presets / 15 MB). Documents, custom fonts and custom CSS stay local.',
                  'スタイル・署名・背景画像をアカウントに同期します（最大 20 件 / 15 MB）。本文・フォント・カスタム CSS は端末内にのみ保存されます。',
                )}
              </small>

              {cloud && (
                <div className="preset-quota" role="status">
                  <Cloud size={14} aria-hidden="true" />
                  <span>
                    {cloud.usage.presets} / {cloud.limits.maxPresets} ·{' '}
                    {formatMb(cloud.usage.bytes)} / {formatMb(cloud.limits.maxTotalBytes)}
                  </span>
                </div>
              )}

              {cloudItems.map((item) => (
                <div className="preset-entry" key={`cloud-${item.id}`}>
                  <button disabled={busy} onClick={() => void applyCloud(item)}>
                    <i
                      style={{
                        background: getTheme(item.config.themeId).surface,
                        color: getTheme(item.config.themeId).accent,
                      }}
                    >
                      Aa
                    </i>
                    <span>
                      {item.name}
                      <small>
                        <Cloud size={11} aria-hidden="true" />{' '}
                        {getTheme(item.config.themeId).name[locale]} · {item.config.canvas.width} ×{' '}
                        {item.config.canvas.minHeight} · {item.config.export.format.toUpperCase()}
                      </small>
                    </span>
                  </button>
                  <button
                    className="icon-button"
                    aria-label={l('导出', 'Export', '書き出し') + ' ' + item.name}
                    disabled={busy}
                    onClick={() => void downloadCloud(item)}
                  >
                    <Download size={16} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label={l('删除', 'Delete', '削除') + ' ' + item.name}
                    disabled={busy}
                    onClick={() =>
                      setConfirming({
                        id: item.id,
                        name: item.name,
                        source: 'cloud',
                        action: 'remove',
                      })
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}

              {localItems.map((item) => (
                <div className="preset-entry" key={`local-${item.id}`}>
                  <button disabled={busy} onClick={() => void applyLocal(item)}>
                    <i
                      style={{
                        background: getTheme(item.themeId).surface,
                        color: getTheme(item.themeId).accent,
                      }}
                    >
                      Aa
                    </i>
                    <span>
                      {item.name}
                      <small>
                        {l('本机', 'Local', 'ローカル')} · {getTheme(item.themeId).name[locale]} ·{' '}
                        {item.canvas.width} × {item.canvas.minHeight} ·{' '}
                        {item.export.format.toUpperCase()}
                      </small>
                    </span>
                  </button>
                  <button
                    className="icon-button"
                    aria-label={l('导出', 'Export', '書き出し') + ' ' + item.name}
                    onClick={() => downloadLocal(item)}
                  >
                    <Download size={16} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label={l('删除', 'Delete', '削除') + ' ' + item.name}
                    disabled={busy}
                    onClick={() =>
                      setConfirming({
                        id: item.id,
                        name: item.name,
                        source: 'local',
                        action: 'remove',
                      })
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}

              {pro && (
                <button
                  className="asset-button"
                  disabled={busy}
                  onClick={() => input.current?.click()}
                >
                  <Upload size={16} />
                  {l('导入 JSON', 'Import JSON', 'JSON を読み込む')}
                </button>
              )}

              <input
                ref={input}
                hidden
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) {
                    void run(async () => {
                      if (file.size > maxPresetSize) throw new Error('size')
                      const parsed = JSON.parse(await file.text())
                      if (user && cloud) {
                        await importJsonToCloud(
                          parsed,
                          cloudItems.map((item) => item.name),
                          cloud.hasImageStorage,
                        )
                      } else {
                        const preset = presetSchema.parse(parsed)
                        let index = 1
                        let label = preset.name
                        while (localItems.some((item) => item.name === label)) {
                          label = preset.name.slice(0, 40) + ' (' + ++index + ')'
                        }
                        await storePreset({ ...preset, name: label })
                      }
                    })
                  }
                }}
              />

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
                    <strong>{confirming.name}</strong>
                    <button className="asset-button" onClick={() => setConfirming(undefined)}>
                      {l('取消', 'Cancel', 'キャンセル')}
                    </button>
                    <button
                      className="primary-button"
                      onClick={() => {
                        const target = confirming
                        setConfirming(undefined)
                        if (target.action === 'remove') {
                          void run(() =>
                            target.source === 'cloud'
                              ? deleteCloudPreset(target.id).then(() => undefined)
                              : removePreset(target.id),
                          )
                        } else {
                          void save(target.id)
                        }
                      }}
                    >
                      {confirming.action === 'remove'
                        ? l('删除', 'Delete', '削除')
                        : l('覆盖', 'Replace', '上書き')}
                    </button>
                  </div>
                </Modal>
              )}

              {error && (
                <small role="alert">
                  {l(
                    '操作失败，请检查网络、素材大小与云端配额（最多 20 套 / 15 MB）。',
                    'Action failed. Check network, image size and cloud quota (20 presets / 15 MB max).',
                    '操作に失敗しました。通信・画像サイズ・容量上限（20 件 / 15 MB）をご確認ください。',
                  )}
                </small>
              )}
            </div>
          </Modal>
        ))}
    </section>
  )
}

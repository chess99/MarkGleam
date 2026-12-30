import { useState, useRef, useEffect } from 'react'
import { Download, Layers, Trash2, Upload } from 'lucide-react'
import { getTheme } from '../data/themes'
import { localize } from '../lib/copy'
import { downloadBlob } from '../lib/download'
import { sanitizeFilename } from '../lib/css'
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
import { t } from '../i18n'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { Modal } from './Modal'
import { ProDialog } from './ProDialog'
import { ProBadge } from './ProBadge'

export function PresetLibrary({
  onToast,
}: {
  onToast: (message: string, kind?: 'success' | 'error') => void
}) {
  const locale = useAppStore((s) => s.locale)
  const { pro } = useAccount()
  const l = localize(locale)
  const title = l('我的预设', 'My presets', 'マイプリセット')
  const [items, setItems] = useState<SavedPreset[]>([])
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [confirming, setConfirming] = useState<{ item: SavedPreset; action: 'remove' | 'replace' }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (pro)
      void listPresets()
        .then(setItems)
        .catch(() => setError(true))
  }, [pro])
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(false)
    try {
      await action()
      setItems(await listPresets())
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const apply = (item: SavedPreset) =>
    run(async () => {
      const style = await applyPreset(item)
      useAppStore.setState((s) => ({
        ...style,
        export: { ...s.export, ...style.export },
        pendingSettingsUndo: null,
      }))
      setOpen(false)
      onToast(l('已应用', 'Applied', '適用しました') + ' · ' + item.name)
    })
  const save = (id?: string) =>
    run(async () => {
      await storePreset(await capturePreset(name, useAppStore.getState()), id)
      setName('')
    })
  const download = (item: SavedPreset) => {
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
      {pro && items.length > 0 && (
        <div className="quick-presets">
          {items.map((item) => (
            <button key={item.id} disabled={busy} onClick={() => apply(item)}>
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
        (!pro ? (
          <ProDialog onClose={() => setOpen(false)} />
        ) : (
          <Modal title={title} onClose={() => setOpen(false)} closeLabel={t(locale, 'close')}>
            <div className="preset-manager">
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const existing = items.find((item) => item.name === name.trim())
                  if (existing) setConfirming({ item: existing, action: 'replace' })
                  else void save()
                }}
              >
                <input
                  aria-label={l('预设名称', 'Preset name', 'プリセット名')}
                  maxLength={48}
                  placeholder={l('例如，公众号长图', 'e.g. Weekly highlights', '例：週刊まとめ')}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <button className="primary-button" disabled={!name.trim() || busy}>
                  {l('保存当前样式', 'Save style', '現在の設定を保存')}
                </button>
              </form>
              <small>
                {l(
                  '预设保存在本机。分享 JSON 前请检查署名、头像、背景和字体授权。正文与自定义 CSS 不会打包。',
                  'Stored locally. Check signature, logo, background and font rights before sharing. Text and custom CSS are excluded.',
                  '端末内に保存します。共有前に署名、ロゴ、背景、フォントの権利をご確認ください。本文とカスタム CSS は含みません。',
                )}
              </small>
              {items.map((item) => (
                <div className="preset-entry" key={item.id}>
                  <button disabled={busy} onClick={() => apply(item)}>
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
                        {getTheme(item.themeId).name[locale]} · {item.canvas.width} ×{' '}
                        {item.canvas.minHeight} · {item.export.format.toUpperCase()}
                      </small>
                    </span>
                  </button>
                  <button
                    className="icon-button"
                    aria-label={l('导出', 'Export', '書き出し') + ' ' + item.name}
                    onClick={() => download(item)}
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
              ))}
              <button
                className="asset-button"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                <Upload size={16} />
                {l('导入 JSON', 'Import JSON', 'JSON を読み込む')}
              </button>
              <input
                ref={input}
                hidden
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file)
                    void run(async () => {
                      if (file.size > maxPresetSize) throw new Error('size')
                      const preset = presetSchema.parse(JSON.parse(await file.text()))
                      let index = 1
                      let label = preset.name
                      while (items.some((item) => item.name === label))
                        label = preset.name.slice(0, 40) + ' (' + ++index + ')'
                      await storePreset({ ...preset, name: label })
                    })
                }}
              />
              {confirming && (
                <Modal compact closeLabel={t(locale, 'close')} onClose={() => setConfirming(undefined)}
                  title={confirming.action === 'remove'
                    ? l('删除预设？', 'Delete preset?', 'プリセットを削除しますか？')
                    : l('覆盖同名预设？', 'Replace preset?', '同名のプリセットを上書きしますか？')}>
                  <div className="preset-confirm">
                    <strong>{confirming.item.name}</strong>
                    <button className="asset-button" onClick={() => setConfirming(undefined)}>
                      {l('取消', 'Cancel', 'キャンセル')}
                    </button>
                    <button className="primary-button" onClick={() => {
                      setConfirming(undefined)
                      if (confirming.action === 'remove') void run(() => removePreset(confirming.item.id))
                      else void save(confirming.item.id)
                    }}>
                      {confirming.action === 'remove' ? l('删除', 'Delete', '削除') : l('覆盖', 'Replace', '上書き')}
                    </button>
                  </div>
                </Modal>
              )}
              {error && (
                <small role="alert">
                  {l(
                    '操作失败，请检查素材、存储空间及预设格式（上限 32 MB）。',
                    'Check assets, storage and preset format (32 MB max).',
                    '素材・保存容量・形式をご確認ください（最大 32 MB）。',
                  )}
                </small>
              )}
            </div>
          </Modal>
        ))}
    </section>
  )
}

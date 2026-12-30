import { getTheme } from '../data/themes'
import { useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { t } from '../i18n'
import { localize } from '../lib/copy'
import { resolveEffectiveStyle } from '../lib/proFeatures'
import { emptyPersonalSignature } from '../lib/signature'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { ExportSignature } from './ExportSignature'
import { ProBadge } from './ProBadge'

async function avatarData(file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024)
    throw new Error('image')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 192
    const ratio = 192 / Math.max(image.naturalWidth, image.naturalHeight)
    const w = image.naturalWidth * ratio,
      h = image.naturalHeight * ratio
    canvas.getContext('2d')!.drawImage(image, (192 - w) / 2, (192 - h) / 2, w, h)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function CleanExportControl({ readOnly = false }: { readOnly?: boolean }) {
  const locale = useAppStore((s) => s.locale)
  const l = localize(locale)
  const { pro, user } = useAccount()
  const themeId = useAppStore((s) => s.themeId)
  const freeThemeId = useAppStore((s) => s.freeThemeId)
  const freeRemoveWatermark = useAppStore((s) => s.freeRemoveWatermark)
  const proPreviewSuppressed = useAppStore((s) => s.proPreviewSuppressed)
  const signature = useAppStore((s) => s.signature)
  const canvas = useAppStore((s) => s.canvas)
  const exportConfig = useAppStore((s) => s.export)
  const inputKind = useAppStore((s) => s.inputKind)
  const update = useAppStore((s) => s.updateSignature)
  const setSignatureMode = useAppStore((s) => s.setSignatureMode)
  const [error, setError] = useState(false)

  const effective = resolveEffectiveStyle(
    {
      themeId,
      freeThemeId,
      freeRemoveWatermark,
      proPreviewSuppressed,
      canvas,
      signature,
      export: exportConfig,
    },
    pro,
  )
  const theme = getTheme(effective.themeId)
  const modes = ['MarkGleam', l('无水印', 'No mark', 'なし'), l('自定义', 'Custom', 'カスタム')]
  const mode = exportConfig.removeWatermark
    ? 1
    : effective.customSignature
      ? readOnly && emptyPersonalSignature(signature)
        ? 1
        : 2
      : effective.hideSignature
        ? 1
        : 0

  if (readOnly)
    return (
      <span className="batch-signature">
        {t(locale, 'signature')} ·{' '}
        {mode === 2 ? signature.name || signature.handle || modes[2] : modes[mode]}
      </span>
    )

  return (
    <div className="signature-mode">
      <div className="mode-title">
        {t(locale, 'signature')}
        {!pro && (
          <span className="signature-custom-tag">
            {l('自定义', 'Custom', 'カスタム')} <ProBadge locale={locale} />
          </span>
        )}
      </div>
      <div className="segmented" role="group" aria-label={t(locale, 'signature')}>
        {modes.map((label, index) => (
          <button
            type="button"
            key={label}
            aria-pressed={mode === index}
            className={index === mode ? 'active' : ''}
            onClick={() => {
              if (index === 0) setSignatureMode('brand')
              else if (index === 1) setSignatureMode('none')
              else setSignatureMode('custom', user?.name?.slice(0, 48) ?? '')
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 2 && (
        <div className="brand-fields">
          {emptyPersonalSignature(signature) && (
            <small role="status">
              {l(
                '填写名称、账号或添加头像后显示署名。',
                'Add a name, handle or logo to show a signature.',
                '名前、アカウント、ロゴのいずれかを設定してください。',
              )}
            </small>
          )}
          <div
            className="brand-sample"
            aria-hidden="true"
            style={
              {
                backgroundColor: canvas.transparent ? theme.surface : effective.backgroundColor,
                '--theme-body-font': theme.bodyFont,
                '--theme-heading-font': theme.headingFont,
              } as React.CSSProperties
            }
          >
            <ExportSignature
              sample
              config={signature}
              inputKind={inputKind}
              locale={locale}
              themeId={theme.id}
              canvasWidth={canvas.width}
              contentWidth={canvas.width - 2 * canvas.paddingX}
              backgroundColor={effective.backgroundColor}
              transparent={canvas.transparent}
            />
          </div>
          <label>
            {l('署名', 'Display name', '表示名')}
            <input
              value={signature.name ?? ''}
              maxLength={48}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          <label>
            {l('账号或网址', 'Handle or website', 'アカウントまたは URL')}
            <input
              placeholder="@name"
              maxLength={96}
              value={signature.handle ?? ''}
              onChange={(e) => update({ handle: e.target.value })}
            />
          </label>
          {signature.style === 'camera' && (
            <label>
              {l('一句话介绍', 'Tagline', 'キャッチコピー')}
              <input
                maxLength={64}
                value={signature.tagline ?? ''}
                onChange={(e) => update({ tagline: e.target.value })}
              />
            </label>
          )}
          <div className="avatar-row">
            <label className="asset-button">
              {signature.avatar ? (
                <img src={signature.avatar} width="26" height="26" alt="" />
              ) : (
                <ImagePlus size={16} />
              )}
              {l('头像或标志', 'Avatar or logo', 'アイコン・ロゴ')}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) {
                    setError(false)
                    void avatarData(file)
                      .then((avatar) => update({ avatar }))
                      .catch(() => setError(true))
                  }
                }}
              />
            </label>
            {signature.avatar && (
              <>
                <button type="button" onClick={() => update({ squareLogo: !signature.squareLogo })}>
                  {signature.squareLogo
                    ? l('改为圆形', 'Circle', '丸形')
                    : l('改为方形', 'Square', '四角形')}
                </button>
                <button type="button" onClick={() => update({ avatar: undefined })}>
                  {t(locale, 'remove')}
                </button>
              </>
            )}
          </div>
          {error && (
            <small role="alert">
              {l(
                '请选择 10 MB 以内的 PNG、JPEG 或 WebP 图片。',
                'Use PNG, JPEG or WebP up to 10 MB.',
                '10 MB 以下の PNG、JPEG、WebP を選んでください。',
              )}
            </small>
          )}
        </div>
      )}
    </div>
  )
}

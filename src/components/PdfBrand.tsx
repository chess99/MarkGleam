import { getTheme } from '../data/themes'
import { localize } from '../lib/copy'
import { resolveEffectiveStyle } from '../lib/proFeatures'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { ProBadge } from './ProBadge'
import type { ExportConfig } from '../types'

export function PdfBrand() {
  const locale = useAppStore((s) => s.locale)
  const themeId = useAppStore((s) => s.themeId)
  const freeThemeId = useAppStore((s) => s.freeThemeId)
  const freeRemoveWatermark = useAppStore((s) => s.freeRemoveWatermark)
  const proPreviewSuppressed = useAppStore((s) => s.proPreviewSuppressed)
  const canvas = useAppStore((s) => s.canvas)
  const config = useAppStore((s) => s.export)
  const signature = useAppStore((s) => s.signature)
  const heading = useAppStore((s) => s.markdown.match(/^#{1,2}\s+(.+)$/m)?.[1])
  const update = useAppStore((s) => s.updateExport)
  const { pro } = useAccount()
  const l = localize(locale)
  const effective = resolveEffectiveStyle(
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
  const theme = getTheme(effective.themeId)
  const title = l('品牌封面与页眉', 'Cover & header style', '表紙とヘッダー')
  return (
    <div className="brand-fields">
      <div className="mode-title">
        {title}
        {!pro && <ProBadge locale={locale} />}
      </div>
      <label>
        {l('页眉样式', 'Header style', 'ヘッダーのスタイル')}
        <select
          value={effective.allowPro ? config.pdfHeaderStyle ?? 'line' : 'line'}
          onChange={(e) =>
            update({ pdfHeaderStyle: e.target.value as ExportConfig['pdfHeaderStyle'] })
          }
        >
          <option value="line">{l('细线', 'Hairline', '細線')}</option>
          <option value="accent">{l('强调色', 'Accent', 'アクセント')}</option>
          <option value="band">{l('色带', 'Band', '帯')}</option>
        </select>
      </label>
      <label className="check-row">
        <input
          type="checkbox"
          checked={effective.allowPro && !!config.pdfCover}
          onChange={(e) => update({ pdfCover: e.target.checked })}
        />
        {l('添加品牌封面', 'Add a cover page', '表紙を追加')}
      </label>
      {effective.allowPro && config.pdfCover && (
        <>
          <div
            className="cover-sample"
            style={{
              background: theme.surface,
              color: theme.text,
              fontFamily: theme.bodyFont,
              aspectRatio: config.pdfOrientation === 'portrait' ? '0.72' : '1.39',
            }}
          >
            <div style={{ borderColor: theme.accent }}>
              <strong style={{ fontFamily: theme.headingFont }}>
                {config.pdfCoverTitle?.trim() || heading || config.filename}
              </strong>
              <span>{config.pdfCoverSubtitle}</span>
            </div>
            {!effective.hideSignature && (
              <small>
                {effective.customSignature
                  ? signature.name || signature.handle
                  : 'MarkGleam'}
              </small>
            )}
          </div>
          <label>
            {l('封面标题', 'Cover title', '表紙タイトル')}
            <input
              placeholder={l(
                '默认使用首个标题或文件名',
                'First heading or file name',
                '最初の見出しまたはファイル名',
              )}
              value={config.pdfCoverTitle ?? ''}
              maxLength={90}
              onChange={(e) => update({ pdfCoverTitle: e.target.value })}
            />
          </label>
          <label>
            {l('副标题', 'Subtitle', 'サブタイトル')}
            <input
              value={config.pdfCoverSubtitle ?? ''}
              maxLength={120}
              onChange={(e) => update({ pdfCoverSubtitle: e.target.value })}
            />
          </label>
        </>
      )}
    </div>
  )
}

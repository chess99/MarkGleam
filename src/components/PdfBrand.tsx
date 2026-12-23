import { getTheme } from '../data/themes'
import { useState } from 'react'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { ProBadge } from './ProBadge'
import { ProDialog } from './ProDialog'
import type { ExportConfig } from '../types'

export function PdfBrand() {
  const locale = useAppStore((s) => s.locale)
  const config = useAppStore((s) => s.export)
  const theme = getTheme(useAppStore((s) => s.themeId))
  const signature = useAppStore((s) => s.signature)
  const heading = useAppStore((s) => s.markdown.match(/^#{1,2}\s+(.+)$/m)?.[1])
  const update = useAppStore((s) => s.updateExport)
  const { membership } = useAccount()
  const [locked, setLocked] = useState(false)
  const l = localize(locale)
  const title = l('品牌封面与页眉', 'Cover & header style', '表紙とヘッダー')
  if (membership?.plan !== 'pro')
    return (
      <>
        <button className="asset-button" onClick={() => setLocked(true)}>
          {title}
          <ProBadge locale={locale} />
        </button>
        {locked && <ProDialog onClose={() => setLocked(false)} />}
      </>
    )
  return (
    <div className="brand-fields">
      <label>
        {l('页眉样式', 'Header style', 'ヘッダーのスタイル')}
        <select
          value={config.pdfHeaderStyle ?? 'line'}
          onChange={(e) =>
            update({ pdfHeaderStyle: e.target.value as ExportConfig['pdfHeaderStyle'] })
          }
        >
          <option value="line">{l('细线', 'Hairline', '細線')}</option>
          <option value="accent">{l('强调色', 'Accent', 'アクセント')}</option>
          <option value="band">{l('色带', 'Band', '帯')}</option>
        </select>
      </label>
      {config.pdfHeaderStyle && config.pdfHeaderStyle !== 'line' && !config.pdfHeader.trim() && (
        <small>
          {l(
            '填写下方页眉文字后，所选样式才会显示。',
            'Enter header text below to show this style.',
            '下のヘッダー欄に文字を入力するとスタイルが反映されます。',
          )}
        </small>
      )}
      <label className="check-row">
        <input
          type="checkbox"
          checked={!!config.pdfCover}
          onChange={(e) => update({ pdfCover: e.target.checked })}
        />
        {l('添加品牌封面', 'Add a cover page', '表紙を追加')}
      </label>
      {config.pdfCover && (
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
            {!config.removeWatermark && (
              <small>{signature.custom ? signature.name : 'MarkGleam'}</small>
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

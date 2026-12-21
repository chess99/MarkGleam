import { Sparkles } from 'lucide-react'
import { PRODUCT } from '../config/product'
import { getTheme } from '../data/themes'
import { getSignaturePalette } from '../lib/signature'
import type { InputKind, Locale, SignatureConfig, ThemeId } from '../types'

const inputLabels: Record<InputKind, Record<Locale, string>> = {
  markdown: { 'zh-CN': 'MARKDOWN', en: 'MARKDOWN', ja: 'MARKDOWN' },
  mermaid: { 'zh-CN': 'MERMAID', en: 'MERMAID', ja: 'MERMAID' },
  formula: { 'zh-CN': 'LATEX', en: 'LATEX', ja: 'LATEX' },
  code: { 'zh-CN': 'CODE', en: 'CODE', ja: 'CODE' },
}

interface ExportSignatureProps {
  config: SignatureConfig
  inputKind: InputKind
  locale: Locale
  themeId: ThemeId
  canvasWidth: number
  contentWidth: number
  backgroundColor: string
  transparent: boolean
  sample?: boolean
}

export function ExportSignature({
  config,
  inputKind,
  locale,
  themeId,
  canvasWidth,
  contentWidth,
  backgroundColor,
  transparent,
  sample,
}: ExportSignatureProps) {
  const theme = getTheme(themeId)
  const inputLabel = inputLabels[inputKind][locale]
  const fontSize = Math.max(11, Math.min(18, canvasWidth * 0.014))
  const palette = getSignaturePalette(transparent ? theme.surface : backgroundColor, transparent)

  const custom = config.custom
  const name = custom ? config.name?.trim() || config.handle?.trim() || '' : PRODUCT.name
  const detail = custom ? config.name?.trim() && config.handle?.trim() : PRODUCT.domain
  if (custom && !name && !config.avatar) return null
  const mark =
    custom && config.avatar ? (
      <img
        className="signature-logo"
        style={{ borderRadius: config.squareLogo ? '18%' : '50%' }}
        alt=""
        src={config.avatar}
      />
    ) : null
  return (
    <footer
      className={[
        'export-signature',
        `signature-${config.style}`,
        `signature-${config.tone}`,
        contentWidth < 360 ? 'signature-compact' : '',
        palette.hasPanel ? 'signature-has-panel' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-personal={custom || undefined}
      data-export-signature={sample ? undefined : true}
      aria-label={
        locale === 'zh-CN'
          ? `${name} 导出署名`
          : locale === 'ja'
            ? `${name} 書き出し署名`
            : `${name} export signature`
      }
      style={
        {
          '--signature-font-size': `${fontSize}px`,
          '--signature-ink': palette.ink,
          '--signature-muted': palette.muted,
          '--signature-border': palette.border,
          '--signature-accent': palette.accent,
          '--signature-panel': palette.panel,
        } as React.CSSProperties
      }
    >
      {config.style === 'minimal' && (
        <>
          <span className="signature-minimal-copy">
            {custom ? mark : <Sparkles size={fontSize * 1.15} strokeWidth={1.7} />}
            {custom ? (
              <strong>{name}</strong>
            ) : (
              <span>
                {locale === 'zh-CN' ? '使用' : locale === 'ja' ? '' : 'Made with'}{' '}
                <strong>{name}</strong>
                {locale === 'zh-CN' ? ' 制作' : locale === 'ja' ? ' で作成' : ''}
              </span>
            )}
          </span>
          {detail && <span className="signature-domain">{detail}</span>}
        </>
      )}

      {config.style === 'camera' && (
        <>
          <span className="signature-brand-lockup">
            {mark ?? (
              <span className="signature-mark" aria-hidden="true">
                <Sparkles size={fontSize * 1.45} strokeWidth={1.7} />
              </span>
            )}
            <span>
              <strong>{name}</strong>
              {custom ? (
                config.tagline && <small>{config.tagline}</small>
              ) : (
                <small>{PRODUCT.signatureTagline[locale]}</small>
              )}
            </span>
          </span>
          <span className="signature-camera-meta">
            <strong>
              {inputLabel} · {theme.name[locale].toUpperCase()}
            </strong>
            <small>
              {canvasWidth} PX{detail && ' · ' + detail}
            </small>
          </span>
        </>
      )}

      {config.style === 'stamp' && (
        <span className="signature-stamp-lockup">
          {mark ?? (
            <span className="signature-stamp-mark" aria-hidden="true">
              {custom ? Array.from(name).slice(0, 2).join('').toUpperCase() : 'MG'}
            </span>
          )}
          <span>
            <strong>{name}</strong>
            {detail && <small>{detail}</small>}
          </span>
        </span>
      )}
    </footer>
  )
}

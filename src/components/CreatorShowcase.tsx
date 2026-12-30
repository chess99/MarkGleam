import { useState } from 'react'
import { creatorThemes, gradient } from '../data/creator'
import { localize } from '../lib/copy'
import { useHydrated } from '../lib/useHydrated'
import type { Locale } from '../types'
import { ExportSignature } from './ExportSignature'

export function CreatorShowcase({ locale }: { locale: Locale }) {
  const l = localize(locale)
  const ready = useHydrated()
  const [index, setIndex] = useState(0)
  const [kind, setKind] = useState<'card' | 'cover'>('card')
  const theme = creatorThemes[index]
  const cover = kind === 'cover'
  return (
    <section className="creator-showcase">
      <div className="showcase-controls" inert={!ready}>
        <h2>{l('预览创作者主题', 'Preview creator themes', '限定テーマを試す')}</h2>
        <div className="segmented">
          {(['card', 'cover'] as const).map((type) => (
            <button
              key={type}
              className={kind === type ? 'active' : ''}
              aria-pressed={kind === type}
              onClick={() => setKind(type)}
            >
              {type === 'card'
                ? l('署名卡片', 'Signed card', '署名カード')
                : l('PDF 封面', 'PDF cover', 'PDF 表紙')}
            </button>
          ))}
        </div>
        <div className="showcase-palette">
          {creatorThemes.map((item, i) => (
            <button
              aria-label={item.name[locale]}
              title={item.name[locale]}
              key={item.id}
              aria-pressed={i === index}
              style={{ background: item.surface, color: item.accent, fontFamily: item.headingFont }}
              onClick={() => setIndex(i)}
            >
              Aa
            </button>
          ))}
        </div>
        <small aria-live="polite">
          {theme.name[locale]} · {index + 1} / {creatorThemes.length}
        </small>
      </div>
      <div className="showcase-art" style={{ background: gradient((index + 2) % 12) }}>
        <article
          className={cover ? 'showcase-cover' : 'showcase-card'}
          data-theme={theme.id}
          style={
            {
              backgroundColor: theme.surface,
              color: theme.text,
              fontFamily: theme.bodyFont,
              '--theme-heading-font': theme.headingFont,
              '--theme-body-font': theme.bodyFont,
              '--theme-accent': theme.accent,
              '--theme-accent-soft': theme.accentSoft,
              '--theme-border': theme.border,
            } as React.CSSProperties
          }
        >
          <small style={{ color: theme.accent }}>FIELD NOTES / 08</small>
          <h2 style={{ fontFamily: theme.headingFont }}>
            {l('光线与留白', 'Light & space', '光と余白')}
          </h2>
          <p>
            {l(
              '把目光留给画面里最重要的部分。',
              'Give the eye a quiet place to rest.',
              '余白が、視線の行き先をつくる。',
            )}
          </p>
          <ExportSignature
            sample
            config={{
              style: cover ? 'minimal' : 'stamp',
              tone: 'solid',
              custom: true,
              name: 'Mika Ito',
              handle: '@mika.notes',
            }}
            inputKind="markdown"
            locale={locale}
            themeId={theme.id}
            canvasWidth={680}
            contentWidth={440}
            backgroundColor={theme.surface}
            transparent={false}
          />
        </article>
      </div>
    </section>
  )
}

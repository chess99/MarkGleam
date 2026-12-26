import { Check } from 'lucide-react'
import { offer, pricingPath } from '../config/pricing'
import { getTheme } from '../data/themes'
import pricing from '../data/pricing.json'
import { t } from '../i18n'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import type { ThemeId } from '../types'
import { useAccount } from './AccountProvider'
import { Modal } from './Modal'

export function ProDialog({ onClose, themeId }: { onClose: () => void; themeId?: ThemeId }) {
  const locale = useAppStore((s) => s.locale)
  const l = localize(locale)
  const { access } = useAccount()
  const { currency, price } = offer(locale, access)
  const theme = themeId && getTheme(themeId)
  return (
    <Modal title="MarkGleam PRO" onClose={onClose} closeLabel={t(locale, 'close')} compact>
      <div className="pro-details">
        {theme && (
          <div
            className="theme-example"
            data-theme={theme.id}
            style={
              {
                backgroundColor: theme.surface,
                color: theme.text,
                fontFamily: theme.bodyFont,
                '--theme-accent': theme.accent,
                '--theme-accent-soft': theme.accentSoft,
                '--theme-border': theme.border,
              } as React.CSSProperties
            }
          >
            <strong style={{ fontFamily: theme.headingFont }}>{theme.name[locale]}</strong>
            <p>{pricing.h1[locale]}</p>
          </div>
        )}
        <ul>
          {pricing.schemaFeatures[locale].map((item) => (
            <li key={item}>
              <Check size={15} />
              {item}
            </li>
          ))}
        </ul>
        <a className="primary-button" href={pricingPath(locale)}>
          {l('查看永久版', 'Explore lifetime access', '買い切り版を見る')}
          {access?.plan && !access.salesPaused ? ' · ' + currency + ' ' + price : ''}
        </a>
      </div>
    </Modal>
  )
}

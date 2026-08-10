import { Crown } from 'lucide-react'
import { t } from '../i18n'
import type { Locale } from '../types'

export function ProBadge({ locale }: { locale: Locale }) {
  return (
    <span className="pro-badge" aria-label={t(locale, 'proFeature')}>
      <Crown size={10} aria-hidden="true" />
      PRO
    </span>
  )
}

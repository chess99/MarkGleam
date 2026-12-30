import { PoweredBy } from '../../saas/src/ui/PoweredBy'
import { PolicyLinks } from './PolicyLinks'
import policy from '../data/policies.json'
import { homePath, pagePath, pricingPath } from '../config/product'
import { rememberLocale } from '../lib/preferences'
import { localize } from '../lib/copy'
import type { Locale } from '../types'
import { BrandMark } from './BrandMark'
import { LanguageSelect } from './LanguageSelect'
import { PrivacyPreferences } from './PrivacyPreferences'

type Policy = (typeof policy.pages)[number]
export function PolicyPage({ page, locale }: { page: Policy; locale: Locale }) {
  const l = localize(locale)
  return (
    <main className="policy-page">
      <header className="pricing-nav">
        <a href={homePath(locale)} className="brand">
          <BrandMark />
          <strong>MarkGleam</strong>
        </a>
        <div>
          <a href={pricingPath(locale)}>PRO</a>
          <LanguageSelect
            locale={locale}
            onChange={(next) => {
              rememberLocale(next)
              window.location.assign(pagePath(page, next))
            }}
          />
        </div>
      </header>
      <article>
        <h1>{page.title[locale]}</h1>
        {page.id === 'privacy' && <PrivacyPreferences locale={locale} />}
        {page.sections[locale].map(([title, text]) => (
          <section key={title}>
            <h2>{title}</h2>
            <p>{text}</p>
          </section>
        ))}
        <h2>{l('联系我们', 'Contact', 'お問い合わせ')}</h2>
        <PolicyLinks locale={locale} />
        <PoweredBy className="powered-by" />
      </article>
    </main>
  )
}

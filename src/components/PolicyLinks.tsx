import { PRODUCT, pagePath } from '../config/product'
import policy from '../data/policies.json'
import { localize } from '../lib/copy'
import type { Locale } from '../types'

export function PolicyLinks({ locale }: { locale: Locale }) {
  return (
    <nav className="policy-links">
      {policy.pages.map((page) => (
        <a key={page.id} href={pagePath(page, locale)}>
          {page.title[locale]}
        </a>
      ))}
      <a href={'mailto:' + PRODUCT.supportEmail}>{PRODUCT.supportEmail}</a>
      <a href="https://cearl.cc/">{localize(locale)('开发者', 'Built by', '開発者')} · Cearl</a>
    </nav>
  )
}

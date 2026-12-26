import product from '../../saas/src/product.json'
import type { Locale } from '../types'

const { lifetime, externalApp } = product
const languageIndex = (locale: Locale) => (locale === 'zh-CN' ? 0 : locale === 'ja' ? 2 : 1)
export const pagePath = (page: { path: string; enPath: string; jaPath: string }, locale: Locale) =>
  [page.path, page.enPath, page.jaPath][languageIndex(locale)]
export const homePath = (locale: Locale) => externalApp.home[languageIndex(locale)]
export const pricingPath = (locale: Locale) => externalApp.pricing[languageIndex(locale)]
export function pricingLocaleFor(pathname: string): Locale | undefined {
  const path = pathname.replace(/\/+$/, '') + '/'
  return (['zh-CN', 'en', 'ja'] as const).find((locale) => pricingPath(locale) === path)
}
export const amountLabel = (amount: number) =>
  '$' + (amount / 100).toFixed(amount % 100 === 0 ? 0 : 2)
export function offer(amount = lifetime.price) {
  return {
    currency: 'USD',
    amount,
    price: amountLabel(amount),
    regular: lifetime.regular > amount ? amountLabel(lifetime.regular) : null,
  }
}

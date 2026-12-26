import product from '../../saas/src/product.json'
import type { AccessSnapshot } from '../lib/account'
import type { Locale } from '../types'

export type Provider = 'stripe' | 'wechat' | 'alipay' | 'sandbox'
const { lifetime, externalApp } = product
const languageIndex = (locale: Locale) => (locale === 'zh-CN' ? 0 : locale === 'ja' ? 2 : 1)
export const homePath = (locale: Locale) => externalApp.home[languageIndex(locale)]
export const pricingPath = (locale: Locale) => externalApp.pricing[languageIndex(locale)]
export function pricingLocaleFor(pathname: string): Locale | undefined {
  const path = pathname.replace(/\/+$/, '') + '/'
  return (['zh-CN', 'en', 'ja'] as const).find((locale) => pricingPath(locale) === path)
}
export const amountLabel = (amount: number, currency: string) =>
  (currency === 'CNY' ? '¥' : '$') + (amount / 100).toFixed(amount % 100 === 0 ? 0 : 2)

export function offer(locale: Locale, access?: AccessSnapshot | null) {
  const cny = locale === 'zh-CN' && (!access || !!access.plan?.cnyPrice)
  const currency = cny ? 'CNY' : 'USD'
  const amount = cny
    ? (access?.plan?.cnyPrice ?? lifetime.cnyPrice)
    : (access?.plan?.price ?? lifetime.price)
  const regular = cny ? lifetime.cnyRegular : lifetime.regular
  return {
    currency,
    amount,
    price: amountLabel(amount, currency),
    regular: regular > amount ? amountLabel(regular, currency) : null,
  }
}

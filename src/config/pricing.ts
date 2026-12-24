import prices from './prices.json'
import type { Locale } from '../types'

export type Provider = 'creem' | 'stripe' | 'wechat' | 'alipay'
export const pricingPath = (locale: Locale) =>
  locale === 'zh-CN' ? '/pricing/' : `/${locale}/pricing/`
export const offer = (locale: Locale) => {
  const currency = locale === 'zh-CN' ? 'CNY' : 'USD'
  const { amount, standard, symbol } = prices[currency]
  return { currency, amount, price: symbol + amount / 100, regular: symbol + standard / 100 }
}

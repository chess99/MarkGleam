import product from '../../platform/src/product.json'
import type { Locale } from '../types'

export const pricingPath = (locale: Locale) =>
  locale === 'zh-CN' ? '/pricing/' : `/${locale}/pricing/`
export const offer = (amount = product.lifetime.price) => {
  const standard = product.lifetime.regular
  const dollars = (cents: number) => '$' + (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)
  return {
    currency: 'USD',
    amount,
    price: dollars(amount),
    regular: amount < standard ? dollars(standard) : '',
  }
}

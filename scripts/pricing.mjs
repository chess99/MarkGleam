import page from '../src/data/pricing.json' with { type: 'json' }
import product from '../platform/src/product.json' with { type: 'json' }
export const priceFor = () => {
  const currency = 'USD'
  return {
    currency,
    amount: product.lifetime.price,
    standard: product.lifetime.regular,
    symbol: '$',
  }
}
const sample = {}
for (const [locale, label] of Object.entries({
  'zh-CN': 'PRO 永久版 · 早鸟价',
  en: 'PRO Lifetime · Early bird',
  ja: 'PRO 買い切り版 · 早期価格',
})) {
  const { currency, symbol, amount, standard } = priceFor()
  sample[locale] =
    label + ' ' + currency + ' ' + symbol + amount / 100 + ' → ' + symbol + standard / 100
}
export const pricingPage = { ...page, sample }

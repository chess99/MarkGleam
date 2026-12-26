import page from '../src/data/pricing.json' with { type: 'json' }
import product from '../saas/src/product.json' with { type: 'json' }

const { lifetime } = product
export const priceFor = () => ({
  currency: 'USD',
  symbol: '$',
  amount: lifetime.price,
  standard: lifetime.regular,
})
const sample = {}
for (const [locale, label] of Object.entries({
  'zh-CN': 'PRO 永久版',
  en: 'PRO Lifetime',
  ja: 'PRO 買い切り版',
})) {
  const { currency, symbol, amount, standard } = priceFor()
  sample[locale] =
    label +
    ' · ' +
    currency +
    ' ' +
    symbol +
    amount / 100 +
    (standard > amount ? ' / ' + symbol + standard / 100 : '')
}
const [path, enPath, jaPath] = product.externalApp.pricing
export const pricingPage = { ...page, path, enPath, jaPath, sample }

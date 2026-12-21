import page from '../src/data/pricing.json' with { type: 'json' }
import prices from '../src/config/prices.json' with { type: 'json' }
export const priceFor = (locale) => {
  const currency = locale === 'zh-CN' ? 'CNY' : 'USD'
  return { currency, ...prices[currency] }
}
const sample = {}
for (const [locale, label] of Object.entries({
  'zh-CN': 'PRO 永久版 · 早鸟价',
  en: 'PRO Lifetime · Early bird',
  ja: 'PRO 買い切り版 · 早期価格',
})) {
  const { currency, symbol, amount, standard } = priceFor(locale)
  sample[locale] =
    label + ' ' + currency + ' ' + symbol + amount / 100 + ' → ' + symbol + standard / 100
}
export const pricingPage = { ...page, sample }

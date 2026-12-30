import page from '../src/data/pricing.json' with { type: 'json' }
import product from '../saas/src/product.json' with { type: 'json' }

const { lifetime } = product
export const priceFor = () => ({
  currency: 'USD',
  amount: lifetime.price,
  standard: lifetime.regular,
})
const [path, enPath, jaPath] = product.externalApp.pricing
export const pricingPage = { ...page, path, enPath, jaPath }

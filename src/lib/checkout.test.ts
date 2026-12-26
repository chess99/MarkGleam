import { afterEach, expect, it, vi } from 'vitest'
import { styleDefaults, surfaceDefaults } from '../../saas/src/contracts/site-presentation'
import type { AccessSnapshot } from './account'
import { checkoutOptions, startCheckout } from './checkout'
import { offer } from '../config/pricing'

const plan = { id: 'pro-lifetime', name: 'PRO', price: 1500, credits: 0 }
const access: AccessSnapshot = {
  user: { id: 'user', name: 'Author', email: 'author@example.invalid' },
  plan,
  order: null,
  entitlement: 'free',
  sandbox: false,
  salesPaused: false,
  checkouts: ['creem'],
  membership: null,
  registration: 'open',
  oauth: [],
  operator: false,
  emailOtp: true,
  selfServiceDeletion: true,
  site: {
    brand: 'MarkGleam',
    brandZh: '',
    defaultTheme: 'light',
    discoveryLocale: 'zh-CN',
    ...styleDefaults,
    ...surfaceDefaults,
  },
}

afterEach(() => vi.unstubAllGlobals())

const order = {
  id: 'ord_1',
  planId: plan.id,
  amount: 1500,
  currency: 'USD',
  status: 'pending',
  createdAt: 1,
} as const

it.each(['zh-CN', 'en', 'ja'] as const)('三种语言共用美元商品和站内报价 · %s', async (locale) => {
  const network = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ order }))
    .mockResolvedValueOnce(Response.json({ url: 'https://checkout.creem.io/pay' }))
  vi.stubGlobal('fetch', network)
  await startCheckout(access, locale, 'create')
  const [create, session] = network.mock.calls
  expect(create[0]).toBe('/api/actions/billing.checkout')
  expect(new Headers(create[1]?.headers).get('idempotency-key')).toBe('create')
  expect(JSON.parse(String(create[1]?.body))).toEqual({
    planId: plan.id,
    expectedPrice: 1500,
    expectedCredits: 0,
    expectedCnyPrice: 0,
  })
  expect(session[0]).toBe('/api/payments/creem/session')
  expect(JSON.parse(String(session[1]?.body))).toEqual({
    orderId: order.id,
    locale: locale === 'zh-CN' ? 'zh' : locale,
  })
  expect(offer()).toMatchObject({ price: '$15', currency: 'USD', regular: '$29' })
})

it('续付原订单时复用冻结金额，拒绝站外链接和状态不符的订单', async () => {
  const network = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ url: 'https://creem.io.invalid/pay' }))
  vi.stubGlobal('fetch', network)
  const previous = { ...access, order: { ...order, amount: 1200, paymentProvider: 'creem' } }
  expect(checkoutOptions(previous).price).toBe('$12')
  await expect(startCheckout(previous, 'en', 'key')).rejects.toThrow('Invalid checkout link')
  expect(network).toHaveBeenCalledTimes(1)
  expect(network.mock.calls[0][0]).toBe('/api/payments/creem/session')
  for (const state of [
    { ...access, entitlement: 'lifetime' as const },
    { ...access, plan: null },
    { ...access, salesPaused: true },
    { ...access, checkouts: ['stripe', 'wechat', 'alipay'] },
    { ...access, order: { ...order, paymentProcessing: true } },
    { ...access, order: { ...order, paymentProvider: 'stripe' } },
    { ...access, checkouts: ['sandbox'] },
  ]) {
    expect(checkoutOptions(state).channel).toBeNull()
    await expect(startCheckout(state, 'ja', 'key')).rejects.toThrow()
  }
  expect(network).toHaveBeenCalledTimes(1)
})

it('促销码按展示的折后金额核价，目录变化后不能误付原价', async () => {
  const promo = { code: 'SAVE20', listPrice: 1500, amount: 1200 }
  const network = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ order: { ...order, amount: 1200 } }))
    .mockResolvedValueOnce(Response.json({ status: 'processing' }))
  vi.stubGlobal('fetch', network)
  expect(checkoutOptions(access, promo).price).toBe('$12')
  await startCheckout(access, 'ja', 'code', promo)
  expect(JSON.parse(String(network.mock.calls[0][1]?.body))).toMatchObject({
    promoCode: 'SAVE20',
    expectedPrice: 1500,
    expectedPromoPrice: 1200,
  })
  await expect(
    startCheckout({ ...access, plan: { ...plan, price: 1600 } }, 'ja', 'new', promo),
  ).rejects.toThrow()
  expect(network).toHaveBeenCalledTimes(2)
})

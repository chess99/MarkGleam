import { afterEach, expect, it, vi } from 'vitest'
import { styleDefaults, surfaceDefaults } from '../../saas/src/contracts/site-presentation'
import type { AccessSnapshot } from './account'
import { checkoutOptions, startCheckout } from './checkout'
import { offer } from '../config/pricing'

const plan = { id: 'pro-lifetime', name: 'PRO', price: 1500, cnyPrice: 6900, credits: 0 }
const access: AccessSnapshot = {
  user: { id: 'user', name: 'Author', email: 'author@example.invalid' },
  plan,
  order: null,
  entitlement: 'free',
  sandbox: false,
  salesPaused: false,
  checkouts: ['wechat', 'alipay', 'stripe'],
  membership: null,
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

it('新建人民币订单先确认双币报价，再以订单号和人民币价格打开支付会话', async () => {
  const result = {
    order: { id: 'new', planId: plan.id, status: 'pending', cnyPrice: plan.cnyPrice },
  }
  const network = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(Response.json({ url: 'https://gateway.example.invalid/pay' }))
  vi.stubGlobal('fetch', network)
  await startCheckout(access, 'alipay', 'zh-CN', 'one-attempt')
  const [create, session] = network.mock.calls
  expect(create[0]).toBe('/api/actions/billing.checkout')
  expect(new Headers(create[1]?.headers).get('idempotency-key')).toBe('one-attempt')
  expect(JSON.parse(String(create[1]?.body))).toEqual({
    planId: plan.id,
    expectedPrice: 1500,
    expectedCnyPrice: 6900,
    expectedCredits: 0,
  })
  expect(session[0]).toBe('/api/payments/alipay/session')
  expect(JSON.parse(String(session[1]?.body))).toEqual({
    orderId: 'new',
    mode: 'pc',
    locale: 'zh',
    expectedAmount: 6900,
  })
})

it('恢复原单沿用锁定的渠道、币种和模式，不重建订单', async () => {
  const existing: AccessSnapshot = {
    ...access,
    order: {
      id: 'existing',
      planId: plan.id,
      amount: 5900,
      cnyPrice: 5900,
      status: 'pending',
      currency: 'CNY',
      paymentMode: 'h5',
      paymentProvider: 'wechat',
      createdAt: 1,
    },
  }
  const network = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ url: 'https://wx.tenpay.com/test' }))
  vi.stubGlobal('fetch', network)
  expect(checkoutOptions(existing, 'ja')).toEqual({
    channels: ['wechat'],
    price: '¥59',
    currency: 'CNY',
  })
  await expect(startCheckout(existing, 'stripe', 'en', 'invalid')).rejects.toThrow()
  await startCheckout(existing, 'wechat', 'ja', 'resume')
  expect(network).toHaveBeenCalledTimes(1)
  expect(JSON.parse(String(network.mock.calls[0][1]?.body))).toEqual({
    orderId: 'existing',
    mode: 'h5',
    locale: 'ja',
    expectedAmount: 5900,
  })
})

it('服务端改价或停卖后更新展示，已有永久权益和正式账户不能再模拟付款', async () => {
  const updated = { ...access, plan: { ...plan, price: 3500, cnyPrice: 12900 } }
  expect(offer('ja', updated)).toMatchObject({ price: '$35', regular: null })
  expect(offer('zh-CN', updated)).toMatchObject({ price: '¥129', regular: null })
  expect(checkoutOptions({ ...access, salesPaused: true }, 'en').channels).toEqual([])
  expect(checkoutOptions({ ...access, entitlement: 'lifetime' }, 'zh-CN').channels).toEqual([])
  await expect(startCheckout(access, 'sandbox', 'en', 'unauthorized')).rejects.toThrow()
})

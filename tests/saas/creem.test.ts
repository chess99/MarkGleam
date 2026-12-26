import { createHmac, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createApi } from '../../saas/src/platform/api.ts'
import { sqliteStore } from '../../saas/src/platform/local.ts'
import product from '../../saas/src/product.json' with { type: 'json' }
import { paymentConfig } from '../../saas/src/modules/billing/config.ts'

const { id: planId, price: amount } = product.lifetime
const origin = 'https://markgleam.example.invalid'
const env = {
  APP_URL: origin,
  BETTER_AUTH_SECRET: randomUUID() + randomUUID(),
  PAYMENT_TEST_MODE: 'true',
  CREEM_API_KEY: 'creem_test_fixture',
  CREEM_WEBHOOK_SECRET: randomUUID(),
  CREEM_PRODUCTS: JSON.stringify({ [planId]: 'prod_test' }),
  STRIPE_SECRET_KEY: 'unused',
  STRIPE_WEBHOOK_SECRET: 'unused',
  PAYPAL_CLIENT_ID: 'unused',
  PAYPAL_CLIENT_SECRET: 'unused',
  PAYPAL_WEBHOOK_ID: 'unused',
}

test('正式渠道白名单和具体商品映射共同约束收款', async (t) => {
  assert.deepEqual(product.paymentChannels, ['creem'])
  assert.deepEqual(paymentConfig({ ...env, PAYMENT_TEST_MODE: 'false' }).payments, [])
  assert.deepEqual(
    paymentConfig({
      ...env,
      PAYMENT_TEST_MODE: 'false',
      CREEM_API_KEY: 'live-fixture',
      ALIPAY_APP_ID: 'unused',
      ALIPAY_SELLER_ID: 'unused',
      ALIPAY_PRIVATE_KEY: 'unused',
      ALIPAY_PUBLIC_KEY: 'unused',
      WECHAT_APP_ID: 'unused',
      WECHAT_MCH_ID: 'unused',
      WECHAT_PRIVATE_KEY: 'unused',
      WECHAT_CERT_SERIAL: 'unused',
      WECHAT_PUBLIC_KEY_ID: 'unused',
      WECHAT_PUBLIC_KEY: 'unused',
      WECHAT_API_V3_KEY: 'x'.repeat(32),
    }).payments,
    ['creem'],
  )
  const db = await sqliteStore(':memory:', 'production', 'migrate')
  t.after(() => db.close())
  const api = createApi(db, { ...env, CREEM_PRODUCTS: '{"other":"prod_wrong"}' })
  const r = await api(new Request(origin + '/api/access'))
  assert.equal(r.status, 200)
  assert.deepEqual((await r.json()).checkouts, [])
})

test('先退款后付款不发权，已绑定的 Creem 订单只有确认失效后才可重建', async (t) => {
  const db = await sqliteStore(':memory:', 'production', 'migrate')
  t.after(() => db.close())
  const api = createApi(db, env)
  let cookie = '',
    orderId = '',
    phase = 'pending',
    created = 0
  async function call(path: string, body?: object, status = 200) {
    const raw = body && JSON.stringify(body)
    const webhook = path.endsWith('/webhook')
    const res = await api(
      new Request(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        body: raw,
        headers: {
          origin,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
          ...(webhook
            ? {
                'creem-signature': createHmac('sha256', env.CREEM_WEBHOOK_SECRET)
                  .update(raw!)
                  .digest('hex'),
              }
            : { cookie }),
        },
      }),
    )
    assert.equal(res.status, status, path + ' ' + (await res.clone().text()))
    const value = res.headers.getSetCookie().find((v) => v.includes('session_token='))
    if (value) cookie = value.split(';')[0]
    return res.json()
  }
  const checkout = () => ({
    id: 'ch_' + created,
    product: 'prod_test',
    mode: 'test',
    request_id: orderId,
    status: phase,
  })
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(new URL(url).origin, 'https://test-api.creem.io')
    if (options.method === 'POST') {
      created++
      return Response.json({ ...checkout(), checkout_url: 'https://test.creem.io/checkout' })
    }
    assert.ok(url.endsWith('checkout_id=ch_' + created))
    return Response.json(checkout())
  })
  const email = 'guest@example.invalid'
  await call('auth/register', { email, name: 'Buyer', password: randomUUID() })
  const buy = async () =>
    (
      await call('actions/billing.checkout', {
        planId,
        expectedPrice: amount,
        expectedCredits: 0,
        expectedCnyPrice: 0,
      })
    ).orderId
  orderId = await buy()
  const cancel = async () => (await call('payments/cancel', { orderId })).status
  assert.equal(await cancel(), 'canceled')
  orderId = await buy()
  await call('payments/creem/session', { orderId })
  assert.equal(await cancel(), 'unconfirmed')
  assert.equal(await buy(), orderId)
  phase = 'processing'
  assert.equal(await cancel(), 'processing')
  await call('payments/creem/session', { orderId }, 409)
  await call('auth/delete', { email }, 409)
  phase = 'expired'
  assert.equal(await cancel(), 'canceled')
  const previous = orderId
  orderId = await buy()
  assert.notEqual(orderId, previous)
  phase = 'pending'
  await call('payments/creem/session', { orderId })
  assert.equal(created, 2)
  phase = 'completed'
  const order = {
    id: 'ord',
    product: 'prod_test',
    type: 'onetime',
    transaction: 'txn',
    mode: 'test',
    status: 'paid',
    amount,
    amount_paid: amount,
    amount_due: amount,
    currency: 'USD',
  }
  const refund = {
    status: 'succeeded',
    checkout: checkout(),
    order,
    transaction: {
      id: 'txn',
      mode: 'test',
      order: 'ord',
      currency: 'USD',
      amount,
      amount_paid: amount,
      status: 'refunded',
      refunded_amount: amount,
    },
  }
  const hook = (eventType: string, object: object, status = 200) =>
    call('payments/creem/webhook', { eventType, object }, status)
  await hook('refund.created', { ...refund, checkout: { ...checkout(), id: 'ch_wrong' } }, 409)
  assert.equal((await call('access')).order.status, 'pending')
  await hook('refund.created', refund)
  await hook('refund.created', refund)
  await hook('checkout.completed', { ...checkout(), order })
  const state = await call('access')
  assert.equal(state.order.status, 'refunded')
  assert.equal(state.entitlement, 'free')
})

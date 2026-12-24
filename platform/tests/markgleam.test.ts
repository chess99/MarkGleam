import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { getPlatformProxy } from 'wrangler'
import type { D1Database } from '@cloudflare/workers-types'
import { openD1 } from '../src/platform/db/runtime.ts'
import { createApi } from '../src/platform/api.ts'
import { product } from '../src/product.ts'

// 使用实际产品配置、正式模式校验和临时本地 D1，仅替换第三方服务响应。
test('MarkGleam · OTP、Creem 本币结账与管理员退款使用同一用户和订单', async (t) => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    remoteBindings: false,
    envFiles: [],
  })
  t.after(() => proxy.dispose())
  const db = await openD1(proxy.env.DB, 'production')
  const origin = 'https://product.example.org',
    email = 'buyer@example.org',
    admin = 'operator@example.org'
  const env = {
    BETTER_AUTH_SECRET: randomUUID() + randomUUID(),
    APP_URL: origin,
    ADMIN_EMAIL: admin,
    EMAIL_FROM: 'noreply@example.org',
    RESEND_API_KEY: 'fixture-mail',
    CREEM_API_KEY: 'creem_test_fixture',
    CREEM_WEBHOOK_SECRET: randomUUID(),
    CREEM_PRODUCTS: '{"pro-lifetime":"prod_test"}',
    PAYMENT_TEST_MODE: 'true',
    STRIPE_SECRET_KEY: 'unused',
    STRIPE_WEBHOOK_SECRET: 'unused',
  }
  const request = createApi(db, env)
  const call = async (
    path: string,
    body?: object,
    cookie = '',
    expected = 200,
    headers: Record<string, string> = {},
  ) => {
    const r = await request(
      new Request(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        body: body && JSON.stringify(body),
        headers: {
          cookie,
          origin,
          'Content-Type': 'application/json',
          'Idempotency-Key': randomUUID(),
          ...headers,
        },
      }),
    )
    assert.equal(r.status, expected, path + ' ' + (r.ok ? '' : await r.clone().text()))
    return r
  }
  const read = async (cookie: string) => (await call('access', undefined, cookie)).json()
  let otp = '',
    orderId = '',
    refunds = 0,
    creates = 0,
    phase = 'pending'
  const transaction = {
    id: 'txn_1',
    order: 'ord_1',
    mode: 'test',
    currency: 'PLN',
    amount: 6000,
    amount_paid: 6600,
    status: 'paid',
    refunded_amount: 0,
  }
  const order = {
    id: 'ord_1',
    mode: 'test',
    product: 'prod_test',
    transaction: 'txn_1',
    type: 'onetime',
    status: 'paid',
    currency: 'USD',
    amount: 1500,
    amount_paid: 1650,
    amount_due: 1650,
    fx_currency: 'PLN',
    fx_amount: 6000,
    fx_amount_due: 6600,
    fx_amount_paid: 6600,
  }
  const checkout = () => ({
    mode: 'test',
    id: 'ch_1',
    product: 'prod_test',
    request_id: orderId,
    units: 1,
    status: phase,
    ...(phase === 'completed' && { order }),
  })
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const body = opts.body ? JSON.parse(String(opts.body)) : null
    if (String(url) === 'https://api.resend.com/emails') {
      assert.equal(body.reply_to, 'support@markgleam.com')
      otp = body.text.match(/\d{6}/)[0]
      return Response.json({ id: 'sent' })
    }
    const u = new URL(url)
    assert.equal(u.origin, 'https://test-api.creem.io')
    if (u.pathname === '/v1/checkouts' && opts.method === 'POST') {
      creates++
      assert.equal(body.product_id, 'prod_test')
      assert.equal(body.customer.email, email)
      assert.equal(body.custom_price, 1500)
      assert.equal(body.success_url, origin + '/ja/pricing/?checkout=' + orderId)
      return Response.json({ ...checkout(), checkout_url: 'https://test.creem.io/fixture' })
    }
    if (u.pathname === '/v1/checkouts') return Response.json(checkout())
    if (u.pathname === '/v1/transactions') return Response.json(transaction)
    if (u.pathname === '/v1/refunds') {
      assert.equal(body.transaction_id, transaction.id)
      refunds++
      transaction.status = 'refunded'
      transaction.refunded_amount = 6600
      return Response.json({ id: 'ref_1', status: 'succeeded' })
    }
    throw Error('Unexpected merchant endpoint')
  })
  const login = async (email: string) => {
    assert.deepEqual(await (await call('auth/otp/send', { email })).json(), { ok: true })
    await call('auth/otp/send', { email }, '', 429)
    const r = await call('auth/otp/verify', { email, otp })
    return r.headers
      .getSetCookie()
      .find((value) => value.includes('session_token='))!
      .split(';')[0]
  }
  const operator = await login(admin),
    buyer = await login(email)
  assert.equal((await read(operator)).operator, true)
  assert.equal((await read(buyer)).operator, false)
  assert.equal((await read(buyer)).checkout, 'creem')
  const planId = product.lifetime!.id
  const buy = async () =>
    (await (await call('actions/billing.checkout', { planId, expectedPrice: 1500 }, buyer)).json())
      .orderId
  const ids = await Promise.all([buy(), buy()])
  assert.equal(ids[0], ids[1])
  orderId = ids[0]
  await call('payments/stripe/session', { orderId }, buyer, 404)
  await call('actions/billing.pay', { orderId }, buyer, 403)
  const open = () => call('payments/creem/session', { orderId, locale: 'ja' }, buyer)
  assert.equal((await (await open()).json()).url, 'https://test.creem.io/fixture')
  phase = 'processing'
  assert.deepEqual(await (await open()).json(), { status: 'processing' })
  assert.equal((await read(buyer)).order.paymentProcessing, true)
  assert.equal(
    (await (await call('payments/cancel', { orderId }, buyer)).json()).status,
    'processing',
  )
  await call('auth/delete', { email }, buyer, 409)
  phase = 'pending'
  assert.equal(
    (await (await call('payments/cancel', { orderId }, buyer)).json()).status,
    'canceled',
  )
  phase = 'completed'
  const paid = { eventType: 'checkout.completed', object: checkout() }
  const notify = (valid = true) =>
    call('payments/creem/webhook', paid, '', valid ? 200 : 400, {
      'creem-signature': valid
        ? createHmac('sha256', env.CREEM_WEBHOOK_SECRET).update(JSON.stringify(paid)).digest('hex')
        : 'invalid',
    })
  await notify(false)
  assert.equal((await read(buyer)).order.status, 'canceled')
  await notify()
  await notify()
  assert.equal((await read(buyer)).order.status, 'paid')
  assert.equal(creates, 1)
  const refund = { orderId, action: 'submit', period: 'withdraw' }
  await call('payments/creem/refund', refund, buyer, 403)
  await call('payments/creem/refund', refund, operator)
  await call('payments/creem/refund', refund, operator)
  assert.equal(refunds, 1)
  assert.equal((await read(buyer)).order.status, 'refunded')
  await notify()
  assert.equal((await read(buyer)).order.status, 'refunded')
  await call('auth/delete', { email }, buyer)
  assert.equal((await read(buyer)).user, null)
})

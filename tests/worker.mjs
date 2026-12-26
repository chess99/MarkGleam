import assert from 'node:assert/strict'
import test from 'node:test'
import { createHmac, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapD1 } from '../saas/src/platform/db/bootstrap.ts'
import product from '../saas/src/product.json' with { type: 'json' }
import { openWorker } from './worker-runtime.mjs'

const origin = 'https://markgleam.example.invalid'
const planId = product.lifetime.id
const amount = product.lifetime.price

test('合并产物的静态站点、邮件验证、支付回查、签名回调、重启与退款', async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'markgleam-worker-'))
  const secret = randomUUID()
  const operator = 'owner@example.invalid'
  const calls = []
  const messages = new Map()
  const bindings = {
    APP_URL: origin,
    ADMIN_EMAIL: operator,
    BETTER_AUTH_SECRET: secret + randomUUID(),
    RESEND_API_KEY: randomUUID(),
    EMAIL_FROM: 'hello@example.invalid',
    PAYMENT_TEST_MODE: 'true',
    STRIPE_SECRET_KEY: randomUUID(),
    STRIPE_WEBHOOK_SECRET: secret,
  }
  let orderId,
    refunded = false,
    mf
  const charge = () => ({
    id: 'ch_fixture',
    currency: 'usd',
    amount,
    amount_captured: amount,
    captured: true,
    paid: true,
    refunded,
    amount_refunded: refunded ? amount : 0,
    disputed: false,
    payment_intent: 'pi_fixture',
    livemode: false,
  })
  const intent = () => ({
    id: 'pi_fixture',
    status: 'succeeded',
    amount,
    amount_received: amount,
    currency: 'usd',
    livemode: false,
    latest_charge: charge(),
  })
  const receipt = () => ({
    id: 'cs_fixture',
    client_reference_id: orderId,
    amount_total: amount,
    payment_status: 'paid',
    mode: 'payment',
    status: 'complete',
    currency: 'usd',
    livemode: false,
    payment_intent: 'pi_fixture',
  })
  const unexpected = []
  const outboundService = async (req) => {
    const url = new URL(req.url)
    if (url.href === 'https://api.resend.com/emails' && req.method === 'POST') {
      const { to, text } = await req.json()
      assert.equal(to.length, 1)
      messages.set(to[0], text)
      return Response.json({ id: randomUUID() })
    }
    const path = req.method + ' ' + url.pathname
    calls.push(path)
    if (url.origin === 'https://api.stripe.com') {
      if (path === 'POST /v1/checkout/sessions') {
        const form = new URLSearchParams(await req.text())
        assert.equal(form.get('client_reference_id'), orderId)
        assert.equal(form.get('line_items[0][price_data][unit_amount]'), String(amount))
        assert.equal(form.get('success_url'), origin + '/ja/pricing/?checkout=' + orderId)
        assert.equal(form.get('locale'), 'ja')
        return Response.json({ id: 'cs_fixture', url: 'https://checkout.stripe.com/c/pay/example' })
      }
      if (path === 'GET /v1/account') return Response.json({ id: 'acct_fixture' })
      if (path === 'GET /v1/checkout/sessions/cs_fixture')
        return Response.json({
          ...receipt(),
          ...(url.searchParams.has('expand[]') && { payment_intent: intent() }),
        })
      if (path === 'GET /v1/payment_intents/pi_fixture') return Response.json(intent())
      if (path === 'GET /v1/refunds')
        return Response.json({
          object: 'list',
          has_more: false,
          data: refunded
            ? [
                {
                  id: 're_fixture',
                  charge: 'ch_fixture',
                  payment_intent: 'pi_fixture',
                  currency: 'usd',
                  amount,
                  status: 'succeeded',
                },
              ]
            : [],
        })
    }
    unexpected.push(path)
    return new Response('Unmatched request', { status: 503 })
  }
  const open = async (paused) => {
    mf = await openWorker({
      data,
      bindings: { ...bindings, TENON_SALES_PAUSED: String(paused) },
      outboundService,
    })
    const db = await mf.getD1Database('DB')
    if (!paused) await bootstrapD1(db, 'production')
    return db
  }
  t.after(async () => {
    try {
      await mf?.dispose()
    } finally {
      await rm(data, { recursive: true, force: true, maxRetries: 5 })
    }
  })
  const db = await open(false)
  for (const page of [
    '/',
    '/en/',
    '/ja/',
    '/pricing/',
    '/en/pricing/',
    '/ja/pricing/',
    '/markdown-to-pdf/',
    '/ja/mermaid-to-image/',
  ]) {
    const response = await mf.dispatchFetch(origin + page)
    assert.equal(response.status, 200, page)
    const html = await response.text()
    assert.match(html, /\/editor-assets\//, page)
    assert.ok(html.includes('href="https://markgleam.com' + page + '"'), page)
    assert.doesNotMatch(html, /TenonBox|image-profiles/)
  }
  const sitemap = await (await mf.dispatchFetch(origin + '/sitemap.xml')).text()
  assert.equal((sitemap.match(/<loc>/g) ?? []).length, 33)
  assert.ok(!sitemap.includes('/compress'))
  for (const [path, heading] of [
    ['/compress', '这个页面不存在'],
    ['/en/missing/', 'Page not found'],
    ['/ja/missing/', 'ページが見つかりません'],
  ]) {
    const missing = await mf.dispatchFetch(origin + path)
    assert.equal(missing.status, 404, path)
    const html = await missing.text()
    assert.ok(html.includes(heading), path)
    assert.match(html, /noindex,follow/)
  }
  assert.equal(
    (
      await db
        .prepare(
          "SELECT count(*) AS n FROM sqlite_schema WHERE type='table' AND name='image_profiles'",
        )
        .first()
    ).n,
    0,
  )
  function browser() {
    let cookie = ''
    return async (path, body, status = 200, extra = {}) => {
      const r = await mf.dispatchFetch(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          origin,
          cookie,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
          ...extra,
        },
        body: body && JSON.stringify(body),
      })
      assert.equal(r.status, status, path)
      const header = r.headers
        .getSetCookie()
        .find((value) => value.startsWith('__Secure-better-auth.session_token='))
      if (header) cookie = header.split(';')[0]
      if (path === 'access') assert.match(r.headers.get('cache-control'), /no-store/)
      return r.json()
    }
  }
  const admin = browser(),
    buyer = browser(),
    guest = browser()
  const login = async (call, email) => {
    const sent = await call('auth/otp/send', { email }, 200, { 'x-tenon-language': 'ja' })
    assert.equal(sent.previewCode, undefined)
    const body = messages.get(email)
    assert.match(body, /MarkGleam.*ログインコード/)
    const otp = body.match(/\b[0-9]{6}\b/)[0]
    await call('auth/otp/verify', { email, otp })
    await guest('auth/otp/verify', { email, otp }, 401)
    return call('access')
  }
  assert.ok((await login(admin, operator)).operator)
  const account = await login(buyer, 'buyer@example.invalid')
  assert.equal(account.entitlement, 'free')
  assert.deepEqual(account.checkouts, ['stripe'])
  assert.equal(account.plan.cnyPrice, product.lifetime.cnyPrice)
  const quote = {
    planId,
    expectedPrice: amount,
    expectedCnyPrice: account.plan.cnyPrice,
    expectedCredits: 0,
  }
  await guest('actions/billing.checkout', quote, 401)
  await buyer('actions/billing.checkout', { ...quote, expectedPrice: 1 }, 409)
  await buyer('actions/billing.checkout', quote, 403, { origin: 'https://outside.invalid' })
  const [a, b] = await Promise.all([
    buyer('actions/billing.checkout', quote),
    buyer('actions/billing.checkout', quote),
  ])
  assert.equal(a.orderId, b.orderId)
  orderId = a.orderId
  await buyer('actions/billing.pay', { orderId }, 403)
  await admin('actions/billing.order', { orderId }, 404)
  await buyer('auth/delete', { email: account.user.email }, 409)
  await buyer('payments/stripe/session', { orderId, locale: 'ja' })
  await buyer('payments/stripe/session', { orderId, locale: 'en' })
  assert.equal(calls.filter((path) => path === 'POST /v1/checkout/sessions').length, 1)
  const pending = await buyer('access')
  assert.equal(pending.entitlement, 'free')
  assert.equal(pending.order.paymentProvider, 'stripe')
  assert.doesNotMatch(JSON.stringify(pending), /cs_fixture|pi_fixture|checkout\.stripe\.com/)
  const hook = async (type, object, status = 200, key = secret) => {
    const event = { type, livemode: false, data: { object } }
    const ts = Math.floor(Date.now() / 1000)
    const signature = createHmac('sha256', key)
      .update(ts + '.' + JSON.stringify(event))
      .digest('hex')
    return guest('payments/stripe/webhook', event, status, {
      'stripe-signature': 't=' + ts + ',v1=' + signature,
    })
  }
  await hook('checkout.session.completed', receipt(), 400, 'wrong')
  await hook('checkout.session.completed', { ...receipt(), amount_total: 1 }, 409)
  await hook('checkout.session.completed', { ...receipt(), id: 'cs_wrong' }, 409)
  assert.equal((await buyer('access')).entitlement, 'free')
  await mf.dispose()
  await open(true)
  const stopped = await buyer('access')
  assert.equal(stopped.user.id, account.user.id)
  assert.deepEqual(stopped.checkouts, [])
  await buyer('actions/billing.checkout', quote, 409)
  await admin('payments/status', { orderId }, 404)
  assert.equal((await buyer('payments/status', { orderId })).status, 'paid')
  await hook('checkout.session.completed', receipt())
  await hook('checkout.session.completed', receipt())
  assert.equal((await buyer('access')).entitlement, 'lifetime')
  assert.equal((await admin('access')).entitlement, 'free')
  await buyer('payments/stripe/refund', { orderId, action: 'submit', period: 'withdraw' }, 403)
  await admin('actions/billing.gift', { userId: account.user.id, planId, memberDays: 7 })
  assert.equal((await buyer('access')).entitlement, 'lifetime')
  refunded = true
  await hook('charge.refunded', charge())
  await hook('charge.refunded', charge())
  const fallback = await buyer('access')
  assert.equal(fallback.order.status, 'refunded')
  assert.equal(fallback.entitlement, 'member')
  assert.equal(fallback.membership.source, 'gift')
  await buyer('auth/logout', {})
  const after = await buyer('access')
  assert.equal(after.user, null)
  assert.equal(after.entitlement, 'free')
  assert.deepEqual(unexpected, [])
})

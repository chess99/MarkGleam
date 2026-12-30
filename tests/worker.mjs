import assert from 'node:assert/strict'
import test from 'node:test'
import { createHmac, randomUUID, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapD1 } from '../saas/src/platform/db/bootstrap.ts'
import product from '../saas/src/product.json' with { type: 'json' }
import pricing from '../src/data/pricing.json' with { type: 'json' }
import { openWorker } from './worker-runtime.mjs'

const origin = 'https://markgleam.example.invalid'
const planId = product.lifetime.id
const amount = product.lifetime.price

test('合并产物的静态站点、邮件验证、支付回查、签名回调、重启与退款', (t) => verifyPurchase(t, false))
test('Creem 余额不足时保留 PRO，重启后可复核，后续全退通知只撤回买断权益', (t) => verifyPurchase(t, true))

async function verifyPurchase(t, rejected) {
  const data = await mkdtemp(join(tmpdir(), 'markgleam-worker-'))
  const secret = randomUUID()
  const traceId = randomUUID()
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
    CREEM_API_KEY: 'creem_test_fixture',
    CREEM_WEBHOOK_SECRET: secret,
    CREEM_PRODUCTS: JSON.stringify({ [planId]: 'prod_test' }),
    STRIPE_SECRET_KEY: randomUUID(),
    STRIPE_WEBHOOK_SECRET: randomUUID(),
  }
  let orderId,
    mf,
    phase = 'pending',
    refunds = 0
  const order = {
    id: 'ord_test',
    currency: 'USD',
    mode: 'test',
    amount,
    amount_paid: 1650,
    amount_due: 1650,
    fx_currency: 'PLN',
    fx_amount: 6000,
    fx_amount_paid: 6600,
    fx_amount_due: 6600,
    product: 'prod_test',
    type: 'onetime',
    status: 'paid',
    transaction: 'tx_test',
  }
  const transaction = {
    id: 'tx_test',
    order: 'ord_test',
    currency: 'PLN',
    amount: 6000,
    amount_paid: 6600,
    status: 'paid',
    refunded_amount: 0,
    mode: 'test',
  }
  const receipt = () => ({
    id: 'ch_test',
    mode: 'test',
    request_id: orderId,
    status: phase,
    product: 'prod_test',
    units: 1,
    ...(phase === 'completed' && { order }),
  })
  const unexpected = []
  const outboundService = async (req) => {
    const url = new URL(req.url)
    if (url.href === 'https://api.resend.com/emails' && req.method === 'POST') {
      const { to, text, reply_to } = await req.json()
      assert.equal(reply_to, 'support@markgleam.com')
      assert.equal(to.length, 1)
      messages.set(to[0], text)
      return Response.json({ id: randomUUID() })
    }
    const path = req.method + ' ' + url.pathname
    calls.push(path)
    if (url.origin === 'https://test-api.creem.io') {
      assert.equal(req.headers.get('x-api-key'), bindings.CREEM_API_KEY)
      if (path === 'POST /v1/checkouts') {
        const body = await req.json()
        assert.equal(body.product_id, 'prod_test')
        assert.equal(body.request_id, orderId)
        assert.equal(body.units, 1)
        assert.equal(body.custom_price, amount)
        assert.equal(body.customer.email, 'buyer@example.invalid')
        assert.equal(body.success_url, origin + '/ja/pricing/?checkout=' + orderId)
        return Response.json({ ...receipt(), checkout_url: 'https://test.creem.io/pay' })
      }
      if (path === 'GET /v1/checkouts') {
        assert.equal(url.searchParams.get('checkout_id'), 'ch_test')
        return Response.json(receipt())
      }
      if (path === 'GET /v1/transactions') {
        assert.equal(url.searchParams.get('transaction_id'), 'tx_test')
        return Response.json(transaction)
      }
      if (path === 'POST /v1/refunds') {
        assert.deepEqual(await req.json(), { transaction_id: 'tx_test' })
        refunds++
        if (rejected) {
          return Response.json({
            trace_id: traceId, status: 400, error: 'Bad Request',
            message: ['Insufficient balance for this refund', 'private@example.invalid'],
          }, { status: 400 })
        }
        transaction.status = 'refunded'
        transaction.refunded_amount = 6600
        return Response.json({ status: 'succeeded', transaction_id: transaction.id, amount: 6600, currency: 'PLN' })
      }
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
    '/refund-policy/',
    '/en/terms/',
    '/ja/privacy/',
    '/markdown-to-pdf/',
    '/ja/mermaid-to-image/',
  ]) {
    const response = await mf.dispatchFetch(origin + page)
    assert.equal(response.status, 200, page)
    const html = await response.text()
    assert.match(html, /\/editor-assets\//, page)
    assert.ok(html.includes('href="https://markgleam.com' + page + '"'), page)
    const withoutCredit = html.replace(/<a class="powered-by" [^>]+>Powered by TenonBox<\/a>/, '')
    assert.doesNotMatch(withoutCredit, /TenonBox|image-profiles/)
  }
  const sitemap = await (await mf.dispatchFetch(origin + '/sitemap.xml')).text()
  assert.equal((sitemap.match(/<loc>/g) ?? []).length, 42)
  assert.ok(!sitemap.includes('/compress'))
  for (const [path, heading] of [
    ['/compress', '这个页面不存在'],
    ['/settings/api-keys', 'Page not found'],
    ['/zh/settings/api-keys', '这个页面不存在'],
    ['/api-explorer', 'Page not found'],
    ['/zh/api-explorer', '这个页面不存在'],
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
  assert.deepEqual(account.checkouts, ['creem'])
  assert.equal(account.plan.price, amount)
  await buyer('actions/admin.accounts', {}, 403)
  const changePrice = (price, enabled = true) =>
    admin('actions/billing.plan', {
      id: planId,
      name: 'MarkGleam PRO',
      interval: 'once',
      credits: 0,
      price,
      enabled,
    })
  await changePrice(1725)
  for (const path of ['/pricing/', '/ja/pricing/', '/en/pricing/']) {
    const r = await mf.dispatchFetch(origin + path)
    assert.match(r.headers.get('cache-control') ?? '', /no-store/)
    const html = await r.text()
    assert.ok(html.includes('<strong data-current-price="1725">$17.25</strong><span>USD</span>'), path)
    assert.doesNotMatch(html, /data-current-price="1500"/)
    assert.ok(html.includes('"price":"17.25"'), path)
    assert.match(html, /data-sales-paused="" hidden=""/)
    assert.doesNotMatch(html, /OutOfStock/)
    assert.match(html, /id="static-steps"/)
  }
  await changePrice(3100)
  const regular = await (await mf.dispatchFetch(origin + '/en/pricing/')).text()
  assert.match(regular, /data-current-price="3100">\$31</)
  assert.doesNotMatch(regular, /data-discount|Launch offer|\$29</)
  await changePrice(3100, false)
  const unavailable = await (await mf.dispatchFetch(origin + '/en/pricing/')).text()
  assert.doesNotMatch(unavailable, /data-current-price|data-discount|static-steps|"offers"|\$15</)
  assert.match(unavailable, /<strong>—<\/strong>/)
  await changePrice(amount)
  assert.equal(account.plan.cnyPrice, undefined)
  const quote = {
    planId,
    expectedPrice: amount,
    expectedCnyPrice: 0,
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
  for (const blocked of ['stripe', 'paypal', 'alipay', 'wechat'])
    await buyer('payments/' + blocked + '/session', { orderId }, 404)
  await buyer('payments/creem/session', { orderId, locale: 'ja' })
  await buyer('payments/creem/session', { orderId, locale: 'en' })
  assert.equal(calls.filter((path) => path === 'POST /v1/checkouts').length, 1)
  const pending = await buyer('access')
  assert.equal(pending.entitlement, 'free')
  assert.equal(pending.order.paymentProvider, 'creem')
  assert.doesNotMatch(JSON.stringify(pending), /ch_test|tx_test|test.creem.io/)
  phase = 'processing'
  assert.equal((await buyer('payments/status', { orderId })).status, 'processing')
  await buyer('payments/creem/session', { orderId }, 409)
  assert.equal((await buyer('payments/cancel', { orderId })).status, 'processing')
  phase = 'completed'
  const hook = async (eventType, object, status = 200, key = secret) => {
    const event = { eventType, object }
    const signature = createHmac('sha256', key).update(JSON.stringify(event)).digest('hex')
    return guest('payments/creem/webhook', event, status, { 'creem-signature': signature })
  }
  await hook('checkout.completed', receipt(), 400, 'wrong')
  await hook('checkout.completed', { ...receipt(), order: { ...order, amount: 1 } }, 409)
  await hook('checkout.completed', { ...receipt(), id: 'other' }, 409)
  assert.equal((await buyer('access')).entitlement, 'free')
  await mf.dispose()
  await open(true)
  const stopped = await buyer('access')
  assert.equal(stopped.user.id, account.user.id)
  assert.equal(stopped.salesPaused, true)
  assert.deepEqual(stopped.checkouts, [])
  for (const [locale, path] of [['zh-CN', '/pricing/'], ['en', '/en/pricing/'], ['ja', '/ja/pricing/']]) {
    const html = await (await mf.dispatchFetch(origin + path)).text()
    assert.ok(html.includes(`<strong data-current-price="${stopped.plan.price}">$${stopped.plan.price / 100}</strong>`), path)
    assert.ok(html.includes('<p data-sales-paused="">' + pricing.salesPaused[locale] + '</p>'), path)
    assert.ok(html.includes('mailto:' + product.supportEmail), path)
    assert.doesNotMatch(html, /id="static-steps"/)
    const graph = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1])['@graph']
    const [offer] = graph.find((item) => item['@type'] === 'WebApplication').offers
    assert.equal(offer.price, String(stopped.plan.price / 100))
    assert.equal(offer.availability, 'https://schema.org/OutOfStock')
  }
  await buyer('actions/billing.checkout', quote, 409)
  await admin('payments/status', { orderId }, 404)
  assert.equal((await buyer('payments/status', { orderId })).status, 'paid')
  await hook('checkout.completed', receipt())
  await hook('checkout.completed', receipt())
  assert.equal((await buyer('access')).entitlement, 'lifetime')
  assert.equal((await admin('access')).entitlement, 'free')
  const refund = { orderId, action: 'submit', period: 'withdraw' }
  await buyer('payments/creem/refund', refund, 403)
  await admin('actions/billing.gift', { userId: account.user.id, planId, memberDays: 7 })
  assert.equal((await buyer('access')).entitlement, 'lifetime')
  const notice = () =>
    hook('refund.created', {
      status: 'succeeded',
      order,
      checkout: receipt(),
      transaction,
      refund_currency: 'PLN',
    })
  await hook('refund.created', {
    status: 'succeeded',
    order,
    checkout: receipt(),
    transaction: { ...transaction, status: 'partialRefund', refunded_amount: 1800 },
    refund_currency: 'PLN',
  })
  assert.equal((await buyer('access')).entitlement, 'lifetime')
  const submitted = await admin('payments/creem/refund', refund)
  const readRefund = (action) => admin('payments/creem/refund', { orderId, action })
  if (rejected) {
    assert.equal(submitted.state, 'failed')
    assert.equal(submitted.local, 'paid')
    assert.equal(submitted.retryable, false)
    assert.deepEqual(submitted.reply, { reason: 'insufficient_balance', httpStatus: 400, traceId })
    const active = await buyer('access')
    assert.equal(active.entitlement, 'lifetime')
    assert.doesNotMatch(JSON.stringify(active), /insufficient_balance|private@example|traceId/)
    await buyer('payments/creem/refund', { orderId, action: 'record' }, 403)
    await mf.dispose()
    await open(true)
    assert.deepEqual((await readRefund('record')).reply, submitted.reply)
    assert.deepEqual((await readRefund('check')).reply, submitted.reply)
  } else {
    assert.equal(submitted.state, 'succeeded')
  }
  await admin('payments/creem/refund', refund)
  assert.equal(refunds, 1)
  if (rejected) {
    // 模拟商户在余额可用后从 Creem 后台完成全退。
    transaction.status = 'refunded'
    transaction.refunded_amount = 6600
  }
  await notice()
  await notice()
  const confirmed = await readRefund('record')
  assert.equal(confirmed.state, 'succeeded')
  assert.equal(confirmed.reply, undefined)
  assert.equal(refunds, 1)
  await hook('checkout.completed', receipt())
  const fallback = await buyer('access')
  assert.equal(fallback.order.status, 'refunded')
  assert.equal(fallback.entitlement, 'member')
  assert.equal(fallback.membership.source, 'gift')
  await buyer('auth/logout', {})
  const after = await buyer('access')
  assert.equal(after.user, null)
  assert.equal(after.entitlement, 'free')
  assert.deepEqual(unexpected, [])
}

test('邀请制 Google 首登在原页提示补码，注册成功后不再需要邀请', async (t) => {
  const email = 'first@example.invalid'
  const invite = randomUUID(),
    client = 'google-fixture',
    kid = randomUUID()
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const token = () => {
    const now = Math.floor(Date.now() / 1000)
    const body =
      encode({ alg: 'RS256', typ: 'JWT', kid }) +
      '.' +
      encode({
        iss: 'https://accounts.google.com',
        aud: client,
        sub: 'owner',
        email,
        email_verified: true,
        name: 'Preview owner',
        iat: now,
        exp: now + 300,
      })
    return body + '.' + sign('sha256', Buffer.from(body), privateKey).toString('base64url')
  }
  const mf = await openWorker({
    bindings: {
      APP_URL: origin,
      ADMIN_EMAIL: email,
      BETTER_AUTH_SECRET: randomUUID() + randomUUID(),
      GOOGLE_CLIENT_ID: client,
      GOOGLE_CLIENT_SECRET: randomUUID(),
      TENON_SALES_PAUSED: 'true',
      TENON_REGISTRATION: 'invite',
      TENON_BOOTSTRAP_INVITE: invite,
    },
    outboundService: async (req) => {
      if (req.url === 'https://oauth2.googleapis.com/token')
        return Response.json({
          access_token: 'fixture',
          token_type: 'Bearer',
          expires_in: 300,
          id_token: token(),
        })
      if (req.url === 'https://www.googleapis.com/oauth2/v3/certs')
        return Response.json({ keys: [jwk] })
      return new Response(null, { status: 503 })
    },
  })
  t.after(() => mf.dispose())
  const db = await mf.getD1Database('DB')
  await bootstrapD1(db, 'production')
  const cookies = new Map()
  const request = async (route, body) => {
    const cookie = Array.from(cookies, ([k, v]) => k + '=' + v).join('; ')
    const r = await mf.dispatchFetch(origin + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      body: body && JSON.stringify(body),
      headers: { origin, cookie, 'content-type': 'application/json' },
    })
    for (const set of r.headers.getSetCookie()) {
      const entry = set.split(';')[0],
        split = entry.indexOf('=')
      const name = entry.slice(0, split),
        value = entry.slice(split + 1)
      if (value) cookies.set(name, value)
      else cookies.delete(name)
    }
    return r
  }
  const login = async (cancel = false) => {
    const start = await request(
      'auth/oauth/google?lang=en&callbackUrl=' + encodeURIComponent('/en/?token=discard'),
    )
    assert.equal(start.status, 302)
    const go = new URL(start.headers.get('location'))
    assert.equal(go.origin, 'https://accounts.google.com')
    assert.equal(go.searchParams.get('redirect_uri'), origin + '/api/identity/callback/google')
    assert.ok(!go.href.includes(invite))
    const q = new URLSearchParams({
      state: go.searchParams.get('state'),
      ...(cancel ? { error: 'access_denied' } : { code: 'test-code' }),
    })
    const finish = await request('identity/callback/google?' + q)
    assert.equal(finish.status, 302)
    return finish.headers.get('location')
  }
  const initial = await (await request('access')).json()
  assert.equal(initial.registration, 'invite')
  assert.equal(initial.salesPaused, true)
  assert.ok(!JSON.stringify(initial).includes(invite))
  assert.equal(await login(true), '/en/?authError=cancelled')
  assert.equal(await login(), '/en/?authError=invitation_required')
  assert.equal((await (await request('access')).json()).user, null)
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM users').first()).n, 0)
  assert.equal((await request('auth/invitation', { invite: randomUUID() })).status, 403)
  const enrolled = await request('auth/invitation', { invite })
  assert.equal(enrolled.status, 200)
  assert.ok(
    enrolled.headers
      .getSetCookie()
      .some((c) => c.includes('tenon_enrollment=') && c.includes('HttpOnly')),
  )
  for (const i of [1, 2]) {
    assert.equal(await login(), '/en/')
    assert.ok(!Array.from(cookies.keys()).some((k) => k.includes('tenon_enrollment')))
    const account = await (await request('access')).json()
    assert.equal(account.user.email, email)
    assert.equal(account.operator, true)
    if (i === 1) assert.equal((await request('auth/logout', {})).status, 200)
  }
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM users').first()).n, 1)
})

import { getAuth } from '../worker/auth'
import { readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { createHmac, createCipheriv, createSign, generateKeyPairSync, webcrypto } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { checkout, channels, settle, verifyCheckout } from '../worker/payments'
import { readMembership } from '../worker/membership'
import type { Env } from '../worker/env'
import { canonical } from '../worker/tenon/domestic-client'

function fixture() {
  vi.stubGlobal('crypto', webcrypto)
  const sql = new DatabaseSync(':memory:')
  for (const name of ['0001_initial', '0002_checkout', '0003_order_retention', '0004_otp_limits'])
    sql.exec(readFileSync('migrations/' + name + '.sql', 'utf8'))
  sql.exec(
    "INSERT INTO user(id,name,email,created_at,updated_at) VALUES ('user','Test','test@example.com',0,0)",
  )
  function prepare(query: string) {
    const statement = sql.prepare(query)
    return {
      bind(...values: SQLInputValue[]) {
        return {
          async raw() {
            statement.setReturnArrays(true)
            return statement.all(...values)
          },
          run() {
            return { meta: statement.run(...values) }
          },
          all() {
            return { results: statement.all(...values) }
          },
          first(key?: string) {
            const row = statement.get(...values)
            return key ? row?.[key] : row
          },
          select: query.startsWith('SELECT'),
        }
      },
    }
  }
  type Bound = ReturnType<ReturnType<typeof prepare>['bind']>
  const DB = {
    prepare,
    batch: (batch: Bound[]) => batch.map((item) => (item.select ? item.all() : item.run())),
  }
  const env = {
    DB,
    PAYMENT_TEST_MODE: 'true',
    STRIPE_SECRET_KEY: 'sk_test_local',
    STRIPE_WEBHOOK_SECRET: 'test',
  } as unknown as Env
  const request = new Request('https://example.com/api/payments/stripe/session')
  return { sql, env, request }
}
afterEach(() => vi.unstubAllGlobals())

// 已退役渠道只对存量订单提供查单、关单和签名回执处理。
function legacyOrder(sql: DatabaseSync, provider: string, session?: string) {
  const orderId = crypto.randomUUID().replaceAll('-', '')
  sql
    .prepare(
      `INSERT INTO purchase_order(id,user_id,product_id,billing_type,amount_cents,currency,status,provider,created_at,updated_at,mode,locale,expires_at,checkout_id,checkout_url)
 VALUES(?,'user','pro-lifetime','once',?,?,'pending',?,1,1,'pc','en',?,?,'https://old.invalid')`,
    )
    .run(
      orderId,
      provider === 'stripe' ? 1500 : 6900,
      provider === 'stripe' ? 'USD' : 'CNY',
      provider,
      Date.now() + 60000,
      session ?? orderId,
    )
  return { orderId }
}

it('disables direct checkout even when legacy credentials are present', async () => {
  const { env, sql, request } = fixture()
  const { onRequestPost } = await import('../functions/api/payments/[provider]/[action]')
  const net = vi.fn()
  vi.stubGlobal('fetch', net)
  for (const provider of ['stripe', 'alipay', 'wechat'] as const) {
    expect(channels(env)[provider]).toBe(false)
    const response = await onRequestPost({
      request,
      env,
      params: { provider, action: 'session' },
      waitUntil() {},
      async next() {
        return new Response()
      },
    })
    expect(response.status).toBe(404)
    await expect(
      checkout(env, request, 'user', provider, {
        locale: 'en',
        mode: 'pc',
        currency: 'USD',
        amount: 1500,
      }),
    ).rejects.toThrow()
  }
  expect(net).not.toHaveBeenCalled()
  expect(sql.prepare('SELECT * FROM purchase_order').all()).toHaveLength(0)
  sql.close()
})

it('matches legacy Stripe sessions and applies paid and refunded events only once', async () => {
  const { env, sql, request } = fixture()
  const { orderId } = legacyOrder(sql, 'stripe', 'cs_test')
  const event = (
    fields: Record<string, unknown>,
    type = 'checkout.session.completed',
    secret = 'test',
  ) => {
    const body = JSON.stringify({
      type,
      livemode: false,
      data: {
        object: {
          id: 'cs_test',
          mode: 'payment',
          payment_status: 'paid',
          currency: 'usd',
          amount_total: 1500,
          client_reference_id: orderId,
          payment_intent: 'pi_test',
          ...fields,
        },
      },
    })
    const time = Math.floor(Date.now() / 1000)
    const signature = createHmac('sha256', secret)
      .update(time + '.' + body)
      .digest('hex')
    return settle(
      env,
      new Request(request.url, {
        method: 'POST',
        body,
        headers: { 'stripe-signature': `t=${time},v1=${signature}` },
      }),
      'stripe',
    )
  }
  await expect(event({}, undefined, 'wrong')).rejects.toThrow()
  await expect(event({ amount_total: 100 })).rejects.toThrow()
  await expect(event({ currency: 'jpy' })).rejects.toThrow()
  await expect(event({ id: 'another' })).rejects.toThrow()
  await event({ payment_status: 'unpaid' })
  expect((await readMembership(env, 'user')).plan).toBe('free')
  await event({})
  await event({})
  expect(await readMembership(env, 'user')).toMatchObject({ plan: 'pro', expiresAt: null })
  await event({ status: 'succeeded', amount: 1500 }, 'refund.created')
  await event({ status: 'succeeded', amount: 1500 }, 'refund.updated')
  await event({})
  expect((await readMembership(env, 'user')).plan).toBe('free')
  expect(sql.prepare('SELECT * FROM membership_grant').all()).toHaveLength(1)
  sql.close()
})

it('matches signed Alipay transactions and disables domestic channels in test mode', async () => {
  const { env, request, sql } = fixture()
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  })
  Object.assign(env, {
    ALIPAY_APP_ID: 'app',
    ALIPAY_SELLER_ID: 'seller',
    ALIPAY_PRIVATE_KEY: privateKey,
    ALIPAY_PUBLIC_KEY: publicKey,
  })
  expect(channels(env).alipay).toBe(false)
  env.PAYMENT_TEST_MODE = 'false'
  expect(channels(env).alipay).toBe(false)
  const session = legacyOrder(sql, 'alipay')
  const event = (total: string) => {
    const params = {
      app_id: 'app',
      seller_id: 'seller',
      charset: 'utf-8',
      trade_no: '123',
      out_trade_no: session.orderId,
      trade_status: 'TRADE_SUCCESS',
      total_amount: total,
      notify_type: 'trade_status_sync',
    }
    const sign = createSign('RSA-SHA256').update(canonical(params)).sign(privateKey, 'base64')
    return settle(
      env,
      new Request(request.url, {
        method: 'POST',
        body: new URLSearchParams({ ...params, sign, sign_type: 'RSA2' }).toString(),
      }),
      'alipay',
    )
  }
  await expect(event('1.00')).rejects.toThrow()
  const lookup = (trade_status: string) => {
    const raw = JSON.stringify({
      code: '10000',
      trade_no: '123',
      seller_id: 'seller',
      trade_status,
      out_trade_no: session.orderId,
      total_amount: '69.00',
    })
    const sign = createSign('RSA-SHA256').update(raw).sign(privateKey, 'base64')
    return new Response(JSON.stringify({ alipay_trade_query_response: JSON.parse(raw), sign }))
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => lookup('TRADE_SUCCESS')),
  )
  expect((await verifyCheckout(env, 'user', 'alipay', session.orderId, true)).status).toBe(
    'awaiting-notice',
  )
  expect((await readMembership(env, 'user')).plan).toBe('free')
  expect(sql.prepare('SELECT status FROM purchase_order').get()?.status).toBe('confirming')
  await expect(
    checkout(env, request, 'user', 'wechat', {
      amount: 6900,
      currency: 'CNY',
      locale: 'zh-CN',
      mode: 'pc',
    }),
  ).rejects.toThrow()
  await event('69.00')
  expect((await readMembership(env, 'user')).plan).toBe('pro')
  sql.close()
})

it('issues a single-use email OTP with a real Better Auth session and a local mail sink', async () => {
  const { env, sql, request } = fixture()
  Object.assign(env, {
    BETTER_AUTH_SECRET: crypto.randomUUID(),
    RESEND_API_KEY: 'local',
    MAIL_FROM: 'mail@example.com',
  })
  let otp = ''
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init) => {
      expect(url).toBe('https://api.resend.com/emails')
      otp = JSON.parse(init.body).text.match(/\d{6}/)[0]
      return Response.json({ id: 'fixture' })
    }),
  )
  const auth = getAuth(env, request)
  const post = (path: string, body: object) =>
    auth.handler(
      new Request('https://example.com/api/auth/' + path, {
        method: 'POST',
        headers: { origin: 'https://example.com', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    )
  const email = 'member@example.com'
  const sent = await post('email-otp/send-verification-otp', { email, type: 'sign-in' })
  expect(sent.status).toBe(200)
  expect(otp).toHaveLength(6)
  expect(
    (await post('email-otp/send-verification-otp', { email: email.toUpperCase(), type: 'sign-in' }))
      .status,
  ).toBe(429)
  expect(JSON.stringify(sql.prepare('SELECT * FROM otp_limit').all())).not.toContain('example.com')
  const result = await post('sign-in/email-otp', { email, otp })
  expect(result.status).toBe(200)
  const cookie = result.headers.get('set-cookie')!.split(';')[0]
  expect((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user.email).toBe(email)
  expect((await post('sign-in/email-otp', { email, otp })).ok).toBe(false)
  const remove = (value: string) =>
    auth.handler(
      new Request('https://example.com/api/auth/delete-user', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          origin: 'https://example.com',
          'x-confirm-account': encodeURIComponent(value),
        },
        body: '{}',
      }),
    )
  expect((await remove('other@example.com')).status).toBe(400)
  sql
    .prepare(
      `INSERT INTO purchase_order (id,user_id,product_id,billing_type,amount_cents,currency,status,provider,created_at,updated_at,expires_at)
     SELECT 'order',id,'pro-lifetime','once',1500,'USD','pending','stripe',1,1,? FROM user WHERE email=?`,
    )
    .run(Date.now() + 60000, email)
  expect((await remove(email)).status).toBe(409)
  sql.exec("UPDATE purchase_order SET status='canceled' WHERE id='order'")
  expect((await remove(email)).status).toBe(200)
  expect(
    sql.prepare("SELECT user_id FROM purchase_order WHERE id='order'").get()?.user_id,
  ).toBeNull()
  sql.close()
})

it('accepts only a matching signed WeChat Native payment and revokes on full refund', async () => {
  const { env, sql, request } = fixture()
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  })
  const key = '12345678901234567890123456789012'
  Object.assign(env, {
    PAYMENT_TEST_MODE: 'false',
    WECHAT_APP_ID: 'app',
    WECHAT_MCH_ID: 'merchant',
    WECHAT_PRIVATE_KEY: privateKey,
    WECHAT_CERT_SERIAL: 'serial',
    WECHAT_PUBLIC_KEY_ID: 'platform',
    WECHAT_PUBLIC_KEY: publicKey,
    WECHAT_API_V3_KEY: key,
  })
  const headers = (body: string) => {
    const time = String(Math.floor(Date.now() / 1000))
    const sign = createSign('RSA-SHA256')
      .update(time + '\nrandom\n' + body + '\n')
      .sign(privateKey, 'base64')
    return {
      'Wechatpay-Timestamp': time,
      'Wechatpay-Nonce': 'random',
      'Wechatpay-Signature': sign,
      'Wechatpay-Serial': 'platform',
    }
  }
  const session = legacyOrder(sql, 'wechat')
  const event = (refund: boolean, mchid = 'merchant') => {
    const plain = {
      mchid,
      appid: 'app',
      trade_type: 'NATIVE',
      trade_state: 'SUCCESS',
      transaction_id: '12345',
      out_trade_no: session.orderId,
      amount: { currency: 'CNY', total: 6900, refund: 6900 },
      refund_id: 'refund',
      refund_status: 'SUCCESS',
    }
    const nonce = '123456789012'
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(Buffer.from('test'))
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(plain)),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString('base64')
    const body = JSON.stringify({
      event_type: refund ? 'REFUND.SUCCESS' : 'TRANSACTION.SUCCESS',
      resource_type: 'encrypt-resource',
      resource: {
        algorithm: 'AEAD_AES_256_GCM',
        original_type: refund ? 'refund' : 'transaction',
        nonce,
        associated_data: 'test',
        ciphertext,
      },
    })
    return settle(
      env,
      new Request(request.url, { method: 'POST', body, headers: headers(body) }),
      'wechat',
    )
  }
  await expect(event(false, 'wrong')).rejects.toThrow()
  const query = (amount: number) => {
    const raw = JSON.stringify({
      trade_state: 'SUCCESS',
      appid: 'app',
      mchid: 'merchant',
      out_trade_no: session.orderId,
      trade_type: 'NATIVE',
      transaction_id: '12345',
      amount: { currency: 'CNY', total: amount, payer_total: amount },
    })
    return new Response(raw, { headers: headers(raw) })
  }
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response('not signed', { status: 503 }))
      .mockResolvedValueOnce(query(1))
      .mockResolvedValueOnce(query(6900)),
  )
  await expect(verifyCheckout(env, 'user', 'wechat', session.orderId)).rejects.toMatchObject({
    upstreamStatus: 503,
  })
  await expect(verifyCheckout(env, 'user', 'wechat', session.orderId)).rejects.toThrow()
  expect((await verifyCheckout(env, 'user', 'wechat', session.orderId, true)).status).toBe('paid')
  await event(false)
  expect((await readMembership(env, 'user')).plan).toBe('pro')
  await event(true)
  expect((await readMembership(env, 'user')).plan).toBe('free')
  sql.close()
})

it('recovers a delayed Stripe notification from the signed-in owner’s bound session', async () => {
  const { env, sql } = fixture()
  const network = vi.fn()
  vi.stubGlobal('fetch', network)
  const { orderId } = legacyOrder(sql, 'stripe', 'cs_test')
  await verifyCheckout(env, 'someone-else')
  expect(network).not.toHaveBeenCalled()
  const session = {
    id: 'cs_test',
    client_reference_id: orderId,
    mode: 'payment',
    livemode: false,
    currency: 'usd',
    amount_total: 1500,
    payment_status: 'paid',
    payment_intent: {
      id: 'pi_test',
      status: 'succeeded',
      amount_received: 1500,
      currency: 'usd',
      metadata: { orderId },
      latest_charge: {
        paid: true,
        payment_intent: 'pi_test',
        currency: 'usd',
        amount: 1500,
        amount_refunded: 0,
        disputed: false,
      },
    },
  }
  network.mockResolvedValueOnce(Response.json({ ...session, client_reference_id: 'other' }))
  await expect(verifyCheckout(env, 'user')).rejects.toThrow()
  expect((await readMembership(env, 'user')).plan).toBe('free')
  network.mockResolvedValueOnce(Response.json(session))
  await verifyCheckout(env, 'user')
  expect((await readMembership(env, 'user')).plan).toBe('pro')
  sql.close()
})

it('retires only a matching unpaid Stripe session and keeps late receipts after account deletion', async () => {
  const { env, request, sql } = fixture()
  const net = vi.fn()
  vi.stubGlobal('fetch', net)
  const { orderId } = legacyOrder(sql, 'stripe', 'cs_original')
  await expect(verifyCheckout(env, 'another', 'stripe', orderId, true)).rejects.toThrow()
  await expect(verifyCheckout(env, 'user', 'stripe', 'wrong', true)).rejects.toThrow()
  expect(net).not.toHaveBeenCalled()
  const original = {
    id: 'cs_original',
    client_reference_id: orderId,
    livemode: false,
    mode: 'payment',
    payment_status: 'unpaid',
    currency: 'usd',
    amount_total: 1500,
  }
  net
    .mockResolvedValueOnce(Response.json(original))
    .mockResolvedValueOnce(new Response('bad', { status: 503 }))
  await expect(verifyCheckout(env, 'user', 'stripe', orderId, true)).rejects.toThrow()
  expect(sql.prepare('SELECT status FROM purchase_order').get()?.status).toBe('pending')
  net
    .mockResolvedValueOnce(Response.json(original))
    .mockResolvedValueOnce(Response.json({ ...original, status: 'expired' }))
  expect((await verifyCheckout(env, 'user', 'stripe', orderId, true)).status).toBe('canceled')
  expect(net.mock.calls.at(-1)?.[0]).toBe(
    'https://api.stripe.com/v1/checkout/sessions/cs_original/expire',
  )
  legacyOrder(sql, 'stripe', 'cs_next')
  const notice = (refund: boolean) => {
    const body = JSON.stringify({
      type: refund ? 'refund.created' : 'checkout.session.completed',
      livemode: false,
      data: {
        object: {
          ...original,
          payment_status: 'paid',
          payment_intent: 'pi_original',
          amount: 1500,
          status: 'succeeded',
        },
      },
    })
    const time = Math.floor(Date.now() / 1000)
    const sign = createHmac('sha256', 'test')
      .update(time + '.' + body)
      .digest('hex')
    return settle(
      env,
      new Request(request.url, {
        method: 'POST',
        body,
        headers: { 'stripe-signature': `t=${time},v1=${sign}` },
      }),
      'stripe',
    )
  }
  await notice(false)
  await notice(false)
  expect((await readMembership(env, 'user')).plan).toBe('pro')
  sql.exec("DELETE FROM user WHERE id='user'")
  expect(sql.prepare('SELECT * FROM membership_grant').all()).toHaveLength(0)
  expect(
    sql
      .prepare('SELECT * FROM purchase_order WHERE user_id IS NULL AND checkout_url IS NULL')
      .all(),
  ).toHaveLength(2)
  await notice(true)
  await notice(true)
  expect(sql.prepare('SELECT status FROM purchase_order WHERE id=?').get(orderId)?.status).toBe(
    'refunded',
  )
  sql.close()
})

it('migrates existing orders and records payments after deletion without recreating access', () => {
  const db = new DatabaseSync(':memory:')
  for (const name of ['0001_initial', '0002_checkout'])
    db.exec(readFileSync('migrations/' + name + '.sql', 'utf8'))
  db.exec(`INSERT INTO user(id,name,email,created_at,updated_at) VALUES ('u','Test','test@example.com',0,0);
 INSERT INTO purchase_order(id,user_id,product_id,billing_type,amount_cents,currency,status,provider,created_at,updated_at,checkout_url)
 VALUES ('original','u','pro-lifetime','once',6900,'CNY','pending','alipay',5,6,'checkout');`)
  db.exec(readFileSync('migrations/0003_order_retention.sql', 'utf8'))
  expect(db.prepare('SELECT * FROM purchase_order').get()).toMatchObject({
    user_id: 'u',
    amount_cents: 6900,
    checkout_url: 'checkout',
  })
  db.exec("DELETE FROM user; UPDATE purchase_order SET status='paid',provider_reference='late';")
  expect(db.prepare('SELECT * FROM purchase_order').get()).toMatchObject({
    user_id: null,
    status: 'paid',
    checkout_url: null,
  })
  expect(db.prepare('SELECT * FROM membership_grant').all()).toHaveLength(0)
  expect(db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0)
  db.close()
})

it('logs only an allowlisted diagnostic for a rejected payment callback', async () => {
  const { onRequestPost } = await import('../functions/api/payments/[provider]/[action]')
  const { env, sql } = fixture()
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const response = await onRequestPost({
      env,
      request: new Request('https://example.com/api/payments/stripe/webhook', {
        method: 'POST',
        body: 'private@example.com SECRET',
      }),
      params: { provider: 'stripe', action: 'webhook' },
      waitUntil() {},
      async next() {
        return new Response()
      },
    })
    expect(response.status).toBe(400)
    const entry = spy.mock.calls[0][0]
    expect(JSON.parse(entry)).toMatchObject({
      provider: 'stripe',
      code: 'signature',
      status: 400,
      requestId: (await response.json()).requestId,
    })
    expect(entry).not.toMatch(/private|SECRET|example.com/)
  } finally {
    spy.mockRestore()
    sql.close()
  }
})

it('closes a legacy Native order only after a signed close receipt', async () => {
  const { env, sql } = fixture()
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  })
  Object.assign(env, {
    PAYMENT_TEST_MODE: 'false',
    WECHAT_APP_ID: 'app',
    WECHAT_MCH_ID: 'merchant',
    WECHAT_PRIVATE_KEY: privateKey,
    WECHAT_CERT_SERIAL: 'serial',
    WECHAT_PUBLIC_KEY_ID: 'platform',
    WECHAT_PUBLIC_KEY: publicKey,
    ALIPAY_PRIVATE_KEY: privateKey,
    ALIPAY_APP_ID: 'app',
  })
  const response = (body: string) => {
    const time = String(Math.floor(Date.now() / 1000))
    const sign = createSign('RSA-SHA256')
      .update(time + '\nrandom\n' + body + '\n')
      .sign(privateKey, 'base64')
    return new Response(body || null, {
      status: body ? 200 : 204,
      headers: {
        'Wechatpay-Timestamp': time,
        'Wechatpay-Nonce': 'random',
        'Wechatpay-Signature': sign,
        'Wechatpay-Serial': 'platform',
      },
    })
  }
  const network = vi.fn()
  vi.stubGlobal('fetch', network)
  const { orderId } = legacyOrder(sql, 'wechat')
  const raw = JSON.stringify({
    mchid: 'merchant',
    appid: 'app',
    out_trade_no: orderId,
    trade_state: 'NOTPAY',
  })
  network
    .mockResolvedValueOnce(response(raw))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  await expect(verifyCheckout(env, 'user', 'wechat', orderId, true)).rejects.toThrow()
  expect(sql.prepare('SELECT status FROM purchase_order').get()?.status).toBe('pending')
  network.mockResolvedValueOnce(response(raw)).mockResolvedValueOnce(response(''))
  expect((await verifyCheckout(env, 'user', 'wechat', orderId, true)).status).toBe('canceled')
  expect(network.mock.calls.at(-1)?.[0]).toContain('/' + orderId + '/close')
  expect(sql.prepare('SELECT status FROM purchase_order').get()?.status).toBe('canceled')
  sql.close()
})

it('supports Creem MoR checkout, signed tax-inclusive webhook, lookup, local cancel and refund', async () => {
  const { env, sql, request } = fixture()
  Object.assign(env, {
    STRIPE_SECRET_KEY: undefined,
    STRIPE_WEBHOOK_SECRET: undefined,
    CREEM_API_KEY: 'creem_test_key',
    CREEM_WEBHOOK_SECRET: 'creem_hook',
    CREEM_PRODUCT_ID: 'prod_lifetime',
  })
  expect(channels(env)).toEqual({ creem: true, stripe: false, alipay: false, wechat: false })

  const network = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url === 'https://test-api.creem.io/v1/checkouts' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      expect(body).toMatchObject({
        product_id: 'prod_lifetime',
        custom_price: 1500,
        units: 1,
        customer: { email: 'test@example.com' },
      })
      return Response.json({
        id: 'ch_1',
        product_id: 'prod_lifetime',
        status: 'pending',
        checkout_url: 'https://test.creem.io/pay/ch_1',
      })
    }
    throw new Error('Unexpected fetch: ' + url)
  })
  vi.stubGlobal('fetch', network)

  const input = { locale: 'en', mode: 'pc', amount: 1500, currency: 'USD' }
  await expect(checkout(env, request, 'user', 'creem', { ...input, amount: 1 })).rejects.toThrow()
  const created = await checkout(env, request, 'user', 'creem', input, 'test@example.com')
  expect(created.url).toBe('https://test.creem.io/pay/ch_1')
  expect((await checkout(env, request, 'user', 'creem', input, 'test@example.com')).orderId).toBe(
    created.orderId,
  )
  expect(network).toHaveBeenCalledTimes(1)

  const hook = (body: object, secret = 'creem_hook') => {
    const raw = JSON.stringify(body)
    const signature = createHmac('sha256', secret).update(raw).digest('hex')
    return settle(
      env,
      new Request('https://example.com/api/payments/creem/webhook', {
        method: 'POST',
        body: raw,
        headers: { 'creem-signature': signature },
      }),
      'creem',
    )
  }

  const paidEvent = {
    eventType: 'checkout.completed',
    object: {
      id: 'ch_1',
      mode: 'test',
      request_id: created.orderId,
      product: 'prod_lifetime',
      status: 'completed',
      order: {
        id: 'ord_1',
        product: 'prod_lifetime',
        type: 'onetime',
        mode: 'test',
        currency: 'USD',
        amount: 1500,
        amount_due: 1650,
        amount_paid: 1650,
        status: 'paid',
        transaction: 'tx_1',
      },
    },
  }
  await expect(hook(paidEvent, 'wrong')).rejects.toThrow()
  await expect(
    hook({ ...paidEvent, object: { ...paidEvent.object, mode: 'prod' } }),
  ).rejects.toThrow()
  await expect(
    hook({ ...paidEvent, object: { ...paidEvent.object, discount: { id: 'disc' } } }),
  ).rejects.toThrow()
  await expect(
    hook({ ...paidEvent, object: { ...paidEvent.object, mode: undefined } }),
  ).rejects.toThrow()
  await expect(
    hook({ ...paidEvent, object: { ...paidEvent.object, product: 'other' } }),
  ).rejects.toThrow()
  await hook(paidEvent)
  await hook(paidEvent)
  await expect(checkout(env, request, 'user', 'creem', input)).rejects.toThrow()
  await expect(
    hook({
      eventType: 'refund.created',
      object: {
        status: 'succeeded',
        transaction: {
          id: 'tx_1',
          mode: 'test',
          currency: 'USD',
          amount: 1500,
          status: 'refunded',
        },
      },
    }),
  ).rejects.toThrow()
  expect((await readMembership(env, 'user')).plan).toBe('pro')

  // Partial refund keeps PRO active; full refund revokes it.
  await hook({
    eventType: 'refund.created',
    object: {
      status: 'succeeded',
      transaction: {
        id: 'tx_1',
        mode: 'test',
        currency: 'USD',
        amount: 1500,
        amount_paid: 1650,
        refunded_amount: 500,
        status: 'refunded',
      },
    },
  })
  expect((await readMembership(env, 'user')).plan).toBe('pro')
  await hook({
    eventType: 'refund.created',
    object: {
      status: 'succeeded',
      transaction: {
        id: 'tx_1',
        mode: 'test',
        currency: 'USD',
        amount: 1500,
        amount_paid: 1650,
        refunded_amount: 1650,
        status: 'refunded',
      },
    },
  })
  expect((await readMembership(env, 'user')).plan).toBe('free')
  sql.close()
})

it('verifies Creem checkout status and settles late webhook after local cancel', async () => {
  const { env, sql, request } = fixture()
  Object.assign(env, {
    CREEM_API_KEY: 'creem_live_key',
    CREEM_WEBHOOK_SECRET: 'creem_hook',
    CREEM_PRODUCT_ID: 'prod_lifetime',
    PAYMENT_TEST_MODE: 'false',
  })
  expect(channels(env).creem).toBe(true)

  let checkoutState: 'pending' | 'processing' | 'expired' | 'completed' = 'pending'
  const txRefunded = 0
  let orderId = ''
  const network = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url === 'https://api.creem.io/v1/checkouts' && init?.method === 'POST') {
      return Response.json({
        id: 'ch_live',
        mode: 'prod',
        product: 'prod_lifetime',
        status: 'pending',
        request_id: JSON.parse(String(init.body)).request_id,
        checkout_url: 'https://creem.io/pay/ch_live',
      })
    }
    if (url.includes('/v1/checkouts?checkout_id=ch_live')) {
      return Response.json({
        id: 'ch_live',
        mode: 'prod',
        request_id: orderId,
        product: 'prod_lifetime',
        status: checkoutState,
        order: {
          id: 'ord_live',
          product: 'prod_lifetime',
          type: 'onetime',
          currency: 'USD',
          amount: 1500,
          amount_due: 1500,
          amount_paid: 1500,
          status: checkoutState === 'completed' ? 'paid' : 'pending',
          transaction: 'tx_live',
        },
      })
    }
    if (url.includes('/v1/transactions?transaction_id=tx_live')) {
      return Response.json({
        id: 'tx_live',
        mode: 'prod',
        currency: 'USD',
        order: 'ord_live',
        amount: 1500,
        amount_paid: 1500,
        status: 'paid',
        refunded_amount: txRefunded,
      })
    }
    throw new Error('Unexpected fetch: ' + url)
  })
  vi.stubGlobal('fetch', network)

  const input = { locale: 'ja', mode: 'h5', amount: 1500, currency: 'USD' }
  orderId = (await checkout(env, request, 'user', 'creem', input)).orderId
  expect((await verifyCheckout(env, 'user', 'creem', orderId)).status).toBe('pending')

  checkoutState = 'processing'
  expect((await verifyCheckout(env, 'user', 'creem', orderId, true)).status).toBe('awaiting-notice')
  expect(sql.prepare('SELECT status FROM purchase_order').get()?.status).toBe('confirming')
  await expect(checkout(env, request, 'user', 'creem', input)).rejects.toThrow()
  checkoutState = 'completed'
  expect((await verifyCheckout(env, 'user', 'creem', orderId)).status).toBe('paid')
  expect((await readMembership(env, 'user')).plan).toBe('pro')

  // Cancel flow on a new order closes locally when unpaid, and late webhook still settles.
  sql.exec('DELETE FROM membership_grant; DELETE FROM purchase_order;')
  checkoutState = 'pending'
  const second = await checkout(env, request, 'user', 'creem', input)
  orderId = second.orderId
  expect((await verifyCheckout(env, 'user', 'creem', orderId, true)).status).toBe('canceled')
  expect(sql.prepare('SELECT status FROM purchase_order WHERE id=?').get(orderId)?.status).toBe(
    'canceled',
  )
  const lateRaw = JSON.stringify({
    eventType: 'checkout.completed',
    object: {
      id: 'ch_live',
      status: 'completed',
      product: 'prod_lifetime',
      mode: 'prod',
      request_id: orderId,
      order: {
        id: 'ord_late',
        product: 'prod_lifetime',
        type: 'onetime',
        currency: 'USD',
        amount: 1500,
        amount_due: 1500,
        amount_paid: 1500,
        status: 'paid',
        transaction: 'tx_late',
      },
    },
  })
  const lateSig = createHmac('sha256', 'creem_hook').update(lateRaw).digest('hex')
  await settle(
    env,
    new Request('https://example.com/api/payments/creem/webhook', {
      method: 'POST',
      body: lateRaw,
      headers: { 'creem-signature': lateSig },
    }),
    'creem',
  )
  expect((await readMembership(env, 'user')).plan).toBe('pro')
  sql.close()
})

it('sends OTP emails with reply_to fallback and logs status on failure', async () => {
  const { env, sql } = fixture()
  Object.assign(env, {
    BETTER_AUTH_SECRET: 's'.repeat(40),
    BETTER_AUTH_URL: 'https://markgleam.com',
    RESEND_API_KEY: 're_test_key',
    MAIL_FROM: 'MarkGleam <noreply@markgleam.com>',
  })
  const sent: Record<string, unknown>[] = []
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return sent.length === 1
        ? new Response(JSON.stringify({ id: 'mail_1' }), { status: 200 })
        : new Response('bad', { status: 422 })
    }),
  )

  const req = new Request('https://markgleam.com/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
    body: JSON.stringify({ email: 'one@example.com', type: 'sign-in' }),
  })
  const auth = getAuth(env, req)
  expect((await auth.handler(req)).status).toBe(200)
  expect(sent[0].reply_to).toBe('support@markgleam.com')

  Object.assign(env, { MAIL_REPLY_TO: 'help@cearl.cc' })
  const req2 = new Request('https://markgleam.com/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.11' },
    body: JSON.stringify({ email: 'two@example.com', type: 'sign-in' }),
  })
  const auth2 = getAuth(env, req2)
  await auth2.handler(req2)
  expect(sent[1].reply_to).toBe('help@cearl.cc')
  expect(errorSpy).toHaveBeenCalledWith(JSON.stringify({ event: 'otp_mail_failed', status: 422 }))
  errorSpy.mockRestore()
  sql.close()
})

it('binds Creem FX payments and refunds to the exact checkout, including out-of-order delivery', async () => {
  const { env, request, sql } = fixture()
  Object.assign(env, {
    CREEM_API_KEY: 'creem_test_local',
    CREEM_WEBHOOK_SECRET: 'hook',
    CREEM_PRODUCT_ID: 'prod_1',
  })
  expect(channels({ ...env, PAYMENT_TEST_MODE: 'false' }).creem).toBe(false)
  const order = {
    id: 'ord',
    mode: 'test',
    product: 'prod_1',
    type: 'onetime',
    currency: 'USD',
    amount: 1500,
    amount_due: 1650,
    amount_paid: 1650,
    status: 'paid',
    transaction: 'txn',
    fx_currency: 'PLN',
    fx_amount: 6000,
    fx_amount_due: 6600,
    fx_amount_paid: 6600,
  }
  const transaction = {
    id: 'txn',
    order: 'ord',
    currency: 'PLN',
    mode: 'test',
    amount: 6000,
    amount_paid: 6600,
    status: 'paid',
    refunded_amount: 0,
  }
  const binding = { id: 'ch', mode: 'test', product: 'prod_1', units: 1 }
  let id = ''
  let product = 'wrong'
  const net = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      const body = JSON.parse(String(init.body))
      id = body.request_id
      expect(body.success_url).toBe('https://example.com/pricing/?checkout=' + id)
      return Response.json({
        ...binding,
        request_id: id,
        product,
        status: 'pending',
        checkout_url: 'https://test.creem.io/pay',
        custom_price: 1500,
      })
    }
    if (url.endsWith('checkout_id=ch'))
      return Response.json({ ...binding, request_id: id, status: 'completed', order })
    expect(url).toMatch(/transaction_id=txn$/)
    return Response.json(transaction)
  })
  vi.stubGlobal('fetch', net)
  const input = { locale: 'zh-CN', amount: 1500, currency: 'USD', mode: 'pc' }
  await expect(checkout(env, request, 'user', 'creem', input)).rejects.toThrow()
  expect(sql.prepare('SELECT checkout_url FROM purchase_order').get()?.checkout_url).toBeNull()
  sql.exec('UPDATE purchase_order SET updated_at=1')
  product = 'prod_1'
  await checkout(env, request, 'user', 'creem', input)
  const linked = { ...binding, request_id: id, status: 'completed' }
  const notify = async (eventType: string, object: unknown) => {
    const body = JSON.stringify({ eventType, object })
    return settle(
      env,
      new Request(request.url, {
        method: 'POST',
        body,
        headers: { 'creem-signature': createHmac('sha256', 'hook').update(body).digest('hex') },
      }),
      'creem',
    )
  }
  const refund = (patch: object = {}) =>
    notify('refund.created', {
      mode: 'test',
      order,
      checkout: linked,
      status: 'succeeded',
      refund_currency: 'PLN',
      transaction: { ...transaction, status: 'refunded', refunded_amount: 6600, ...patch },
    })
  await expect(refund({ currency: 'USD' })).rejects.toThrow()
  await expect(refund({ amount_paid: null, refunded_amount: null })).rejects.toThrow()
  await expect(refund({ order: 'wrong' })).rejects.toThrow()
  await refund()
  await notify('checkout.completed', { ...linked, order })
  expect((await readMembership(env, 'user')).plan).toBe('free')
  expect(sql.prepare('SELECT status FROM purchase_order').get()?.status).toBe('refunded')
  sql.exec('DELETE FROM purchase_order')
  await checkout(env, request, 'user', 'creem', input)
  linked.request_id = id
  expect((await verifyCheckout(env, 'user', 'creem', id)).status).toBe('paid')
  await refund({ refunded_amount: 1650 })
  expect((await readMembership(env, 'user')).plan).toBe('pro')
  await refund()
  await refund()
  expect((await readMembership(env, 'user')).plan).toBe('free')
  sql.close()
})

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
  for (const name of ['0001_initial', '0002_checkout'])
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

it('locks the server quote, binds the Stripe session and applies paid and refunded events only once', async () => {
  const { env, sql, request } = fixture()
  const network = vi.fn(async () =>
    Response.json({ url: 'https://checkout.stripe.com/c/pay/test', id: 'cs_test' }),
  )
  vi.stubGlobal('fetch', network)
  const input = { locale: 'en', mode: 'pc', amount: 1500, currency: 'USD' }
  await expect(checkout(env, request, 'user', 'stripe', { ...input, amount: 1 })).rejects.toThrow()
  const { orderId } = await checkout(env, request, 'user', 'stripe', input)
  expect((await checkout(env, request, 'user', 'stripe', input)).orderId).toBe(orderId)
  expect(network).toHaveBeenCalledTimes(1)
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
  await expect(checkout(env, request, 'user', 'stripe', input)).rejects.toThrow()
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
  expect(channels(env).alipay).toBe(true)
  expect(channels(env).stripe).toBe(false)
  const session = await checkout(env, request, 'user', 'alipay', {
    amount: 6900,
    currency: 'CNY',
    locale: 'zh-CN',
    mode: 'pc',
  })
  expect(session.url).toContain('alipay.trade.page.pay')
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
  const result = await post('sign-in/email-otp', { email, otp })
  expect(result.status).toBe(200)
  const cookie = result.headers.get('set-cookie')!.split(';')[0]
  expect((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user.email).toBe(email)
  expect((await post('sign-in/email-otp', { email, otp })).ok).toBe(false)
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
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const body = JSON.stringify({ code_url: 'weixin://wxpay/bizpayurl?pr=test' })
      return new Response(body, { headers: headers(body) })
    }),
  )
  const input = { amount: 6900, currency: 'CNY', locale: 'zh-CN', mode: 'pc' }
  const session = await checkout(env, request, 'user', 'wechat', input)
  expect(session.qr).toContain('data:image/svg+xml;base64,')
  const event = (refund: boolean, mchid = 'merchant') => {
    const plain = {
      mchid,
      appid: 'app',
      trade_type: 'NATIVE',
      trade_state: 'SUCCESS',
      transaction_id: 'transaction',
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
  await event(false)
  expect((await readMembership(env, 'user')).plan).toBe('pro')
  await event(true)
  expect((await readMembership(env, 'user')).plan).toBe('free')
  sql.close()
})

it('recovers a delayed Stripe notification from the signed-in owner’s bound session', async () => {
  const { env, request, sql } = fixture()
  const network = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ url: 'https://checkout.stripe.com/c/pay/test', id: 'cs_test' }),
    )
  vi.stubGlobal('fetch', network)
  const { orderId } = await checkout(env, request, 'user', 'stripe', {
    amount: 1500,
    currency: 'USD',
    locale: 'ja',
    mode: 'pc',
  })
  await verifyCheckout(env, 'someone-else')
  expect(network).toHaveBeenCalledTimes(1)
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

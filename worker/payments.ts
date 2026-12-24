import { offer, pricingPath, type Provider } from '../src/config/pricing'
import type { Locale } from '../src/types'
import type { Env } from './env'
import { alipay, aliNotice, wechat, wxNotice } from './tenon/domestic'
import { closeDomestic, domesticStatus, type CheckResult } from './tenon/checkout-status'
import { creem, creemNotice, lookupCreem } from './tenon/creem'
import { expireStripe, lookupStripe, stripe, stripeNotice } from './tenon/stripe'
import { paymentQR } from './tenon/qr'
import { ensure, https, string } from './tenon/http'

const isUsd = (provider: Provider) => provider === 'stripe' || provider === 'creem'

export function channels(env: Env): Record<Provider, boolean> {
  const test = env.PAYMENT_TEST_MODE === 'true'
  const live = env.PAYMENT_TEST_MODE === 'false'
  return {
    creem: Boolean(
      (test || live) && env.CREEM_API_KEY && env.CREEM_WEBHOOK_SECRET && env.CREEM_PRODUCT_ID,
    ),
    stripe: Boolean(
      env.STRIPE_WEBHOOK_SECRET &&
      env.STRIPE_SECRET_KEY?.startsWith(test ? 'sk_test_' : 'sk_live_') &&
      (test || live),
    ),
    alipay: Boolean(
      live &&
      env.ALIPAY_APP_ID &&
      env.ALIPAY_SELLER_ID &&
      env.ALIPAY_PRIVATE_KEY &&
      env.ALIPAY_PUBLIC_KEY,
    ),
    wechat: Boolean(
      live &&
      env.WECHAT_APP_ID &&
      env.WECHAT_MCH_ID &&
      env.WECHAT_PRIVATE_KEY &&
      env.WECHAT_CERT_SERIAL &&
      env.WECHAT_PUBLIC_KEY_ID &&
      env.WECHAT_PUBLIC_KEY &&
      env.WECHAT_API_V3_KEY?.length === 32,
    ),
  }
}

interface Order {
  id: string
  provider: Provider
  currency: string
  amount_cents: number
  updated_at: number
  mode: string
  locale: Locale
  expires_at: number
  checkout_url: string | null
  checkout_id: string | null
  provider_reference: string | null
  status: string
}

export async function checkout(
  env: Env,
  request: Request,
  userId: string,
  provider: Provider,
  input: Record<string, unknown>,
  verifiedEmail?: string,
) {
  const origin = new URL(request.url).origin
  const { locale, mode } = input
  ensure(locale === 'zh-CN' || locale === 'en' || locale === 'ja', 'locale', 400)
  ensure(mode === 'pc' || mode === 'h5', 'mode', 400)
  const { currency, amount } = offer(locale)
  ensure(
    isUsd(provider) === (currency === 'USD') &&
      input.amount === amount &&
      input.currency === currency,
    'price',
    400,
  )
  const ip = request.headers.get('CF-Connecting-IP') || ''
  if (provider === 'wechat' && mode === 'h5') ensure(/^[a-f0-9.:]+$/i.test(ip), 'ip', 400)

  const now = Date.now()
  const id = crypto.randomUUID().replaceAll('-', '')
  const expires = now + (isUsd(provider) ? 60 : 30) * 60000
  const db = env.DB
  const results = await db.batch([
    db
      .prepare(
        "UPDATE purchase_order SET status='expired',checkout_url=NULL, updated_at=? WHERE user_id=? AND status='pending' AND expires_at<=?",
      )
      .bind(now, userId, now),
    db
      .prepare(
        `INSERT OR IGNORE INTO purchase_order
      (id,user_id,product_id,billing_type,amount_cents,currency,status,provider,created_at,updated_at,mode,locale,expires_at)
      SELECT ?,?,'pro-lifetime','once',?,?,'pending',?,?,?,?,?,?
      WHERE NOT EXISTS(SELECT 1 FROM membership_grant WHERE user_id=? AND status='active' AND expires_at IS NULL)`,
      )
      .bind(id, userId, amount, currency, provider, now, now, mode, locale, expires, userId),
    db
      .prepare(
        `SELECT * FROM purchase_order WHERE user_id=? AND product_id='pro-lifetime' AND status='pending'
      AND NOT EXISTS(SELECT 1 FROM membership_grant WHERE user_id=? AND status='active' AND expires_at IS NULL)`,
      )
      .bind(userId, userId),
  ])
  const row = results[2].results[0] as unknown as Order
  ensure(
    row &&
      row.provider === provider &&
      row.amount_cents === amount &&
      row.currency === currency &&
      (isUsd(provider) || row.mode === mode),
    'pending',
    409,
  )
  const result = (url: string) => ({
    orderId: row.id,
    ...(url.startsWith('weixin:') ? { qr: paymentQR(url) } : { url }),
  })
  if (row.checkout_url) {
    if (provider !== 'wechat' || mode !== 'h5' || now - row.updated_at < 240000)
      return result(row.checkout_url)
    // 微信 H5 唤起链接只在短时间内有效。保留原订单号并重新获取链接。
    const cleared = await db
      .prepare(
        "UPDATE purchase_order SET checkout_url=NULL WHERE id=? AND status='pending' AND updated_at=?",
      )
      .bind(row.id, row.updated_at)
      .run()
    ensure(cleared.meta.changes, 'pending', 409)
  }
  if (row.id !== id) {
    const lock = await db
      .prepare(
        "UPDATE purchase_order SET updated_at=? WHERE id=? AND status='pending' AND checkout_url IS NULL AND updated_at<?",
      )
      .bind(now, row.id, now - 30000)
      .run()
    ensure(lock.meta.changes, 'pending', 409)
  }
  const back = origin + pricingPath(row.locale) + '?checkout=' + row.id
  let target: string
  let sessionId = row.id
  if (provider === 'stripe') {
    const session = await stripe(
      env,
      {
        id: row.id,
        amount,
        expires: Math.floor(row.expires_at / 1000),
        locale: row.locale === 'ja' ? 'ja' : 'en',
        email: verifiedEmail,
      },
      back,
    )
    sessionId = string(session.id)
    const url = https(session.url)
    ensure(url.hostname === 'checkout.stripe.com')
    target = url.href
  } else if (provider === 'creem') {
    const session = await creem(env, { id: row.id, amount, email: verifiedEmail }, back)
    sessionId = session.id
    target = session.url
  } else {
    const bill = {
      number: row.id,
      total: amount,
      subject: 'MarkGleam PRO 永久版',
      mode: mode as 'pc' | 'h5',
      origin,
      returnUrl: back,
      expires: row.expires_at,
    }
    target = provider === 'wechat' ? await wechat(env, bill, ip) : await alipay(env, bill)
  }
  const update = await db
    .prepare(
      "UPDATE purchase_order SET checkout_id=?,checkout_url=?,updated_at=? WHERE id=? AND status='pending' AND checkout_url IS NULL",
    )
    .bind(sessionId, target, Date.now(), row.id)
    .run()
  ensure(update.meta.changes, 'pending', 409)
  return result(target)
}

export async function settle(env: Env, request: Request, provider: Provider) {
  const raw = await request.text()
  ensure(raw.length <= 256 * 1024, 'size', 413)
  const receipt =
    provider === 'stripe'
      ? await stripeNotice(request, raw, env)
      : provider === 'creem'
        ? await creemNotice(request, raw, env)
        : provider === 'wechat'
          ? await wxNotice(env, request.headers, raw)
          : await aliNotice(env, raw)
  if (!receipt || ('partial' in receipt && receipt.partial)) return
  const db = env.DB
  const refund = receipt.refund
  const row = await db
    .prepare(
      `SELECT * FROM purchase_order WHERE product_id='pro-lifetime' AND provider=? AND ${refund ? 'provider_reference' : 'id'}=?`,
    )
    .bind(provider, refund ? receipt.trade : receipt.number)
    .first<Order>()
  ensure(
    row &&
      row.amount_cents === receipt.total &&
      row.currency === (isUsd(provider) ? 'USD' : 'CNY'),
    'mismatch',
    409,
  )
  if (receipt.number) ensure(row.id === receipt.number, 'order', 409)
  if ('session' in receipt) ensure(row.checkout_id === receipt.session, 'session', 409)
  if ('mode' in receipt && receipt.mode) ensure(row.mode === receipt.mode, 'mode', 409)
  if (row.provider_reference) ensure(row.provider_reference === receipt.trade, 'transaction', 409)
  if (refund) {
    await db
      .prepare(
        "UPDATE purchase_order SET status='refunded',updated_at=? WHERE id=? AND status='paid' AND provider_reference=?",
      )
      .bind(Date.now(), row.id, receipt.trade)
      .run()
  } else {
    await markPaid(env, row.id, receipt.trade)
  }
}

async function inspectOrder(env: Env, order: Order): Promise<CheckResult> {
  if (!order.checkout_id) return { status: 'pending' }
  if (order.provider === 'stripe') {
    const trade = await lookupStripe(env, order.checkout_id, order.id, order.amount_cents)
    return trade ? { status: 'paid', trade } : { status: 'pending' }
  }
  if (order.provider === 'creem') {
    return lookupCreem(env, order.checkout_id, order.id, order.amount_cents)
  }
  return domesticStatus(env, { ...order, provider: order.provider })
}

// 查单和关单共用原始渠道绑定。取消请求必须指定用户刚确认的那一单。
export async function verifyCheckout(
  env: Env,
  userId: string,
  provider: Provider = 'stripe',
  orderId?: string,
  cancel = false,
) {
  ensure(!cancel || Boolean(orderId), 'order', 400)
  const order = await env.DB.prepare(
    `SELECT * FROM purchase_order WHERE user_id=? AND product_id='pro-lifetime'
  AND provider=? AND status IN ('pending','confirming') AND (? IS NULL OR id=?)`,
  )
    .bind(userId, provider, orderId ?? null, orderId ?? null)
    .first<Order>()
  if (!order) {
    ensure(!cancel, 'order', 409)
    return { status: 'unconfirmed' }
  }
  ensure(order.currency === (isUsd(provider) ? 'USD' : 'CNY'), 'mismatch', 409)
  const result = await inspectOrder(env, order)
  if (result.status === 'paid') {
    await markPaid(env, order.id, result.trade)
    return { status: 'paid' }
  }
  if (result.status === 'awaiting-notice') {
    // 有签名的支付宝已支付状态跨设备保留。回执迟到时不再展示或创建另一笔付款。
    if (provider === 'alipay' && order.status === 'pending')
      await env.DB.prepare(
        "UPDATE purchase_order SET status='confirming',checkout_url=NULL,updated_at=? WHERE id=? AND status='pending'",
      )
        .bind(Date.now(), order.id)
        .run()
    return { status: result.status }
  }
  if (order.status === 'confirming' && result.status !== 'closed')
    return { status: 'awaiting-notice' }
  if (!cancel && result.status !== 'closed') return { status: 'pending' }
  if (result.status !== 'closed') {
    if (!order.checkout_id) ensure(Date.now() - order.updated_at >= 30000, 'in_progress', 409)
    else if (provider === 'stripe') await expireStripe(env, order.checkout_id, order.id)
    // Creem has no remote expire endpoint; unpaid check already ran above,
    // and late payment webhooks are still settled by markPaid + lifetime_paid trigger.
    else if (provider !== 'creem') await closeDomestic(env, { ...order, provider })
  }
  const closed = await env.DB.prepare(
    `UPDATE purchase_order SET status='canceled',checkout_url=NULL,updated_at=?
   WHERE id=? AND user_id=? AND provider=? AND status IN ('pending','confirming') AND updated_at=?`,
  )
    .bind(Date.now(), order.id, userId, provider, order.updated_at)
    .run()
  ensure(closed.meta.changes, 'order_changed', 409)
  return { status: 'canceled' }
}

async function markPaid(env: Env, id: string, trade: string) {
  const db = env.DB
  const paid = await db
    .prepare(
      "UPDATE purchase_order SET status='paid',checkout_url=NULL,provider_reference=?,updated_at=? WHERE id=? AND status IN ('pending','confirming','expired','canceled')",
    )
    .bind(trade, Date.now(), id)
    .run()
  if (!paid.meta.changes) {
    const current = await db
      .prepare('SELECT provider_reference FROM purchase_order WHERE id=?')
      .bind(id)
      .first<string>('provider_reference')
    ensure(current === trade, 'transaction', 409)
  }
}

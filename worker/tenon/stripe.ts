// Adapted from TenonBox a35ae7a for MarkGleam Pages and D1. See LICENSE and NOTICE.
import { ensure, object, post, verify, string, gatewayError } from './http'
import type { Env as ProviderEnv } from '../env'
const stripeVersion = '2024-06-20'
export async function stripe(
  env: ProviderEnv,
  row: { id: string; amount: number; expires: number; locale: 'en' | 'ja'; email?: string },
  back: string,
) {
  const body = new URLSearchParams({
    'payment_method_types[0]': 'card',
    locale: row.locale,
    ...(row.email ? { customer_email: row.email } : {}),
    mode: 'payment',
    client_reference_id: row.id,
    success_url: back,
    cancel_url: back + '&cancel=1',
    expires_at: String(row.expires),
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(row.amount),
    'line_items[0][price_data][product_data][name]': 'MarkGleam PRO Lifetime',
    'payment_intent_data[metadata][orderId]': row.id,
  })
  return post(
    'https://api.stripe.com/v1/checkout/sessions',
    {
      Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY,
      'Idempotency-Key': row.id,
      'Stripe-Version': stripeVersion,
    },
    body,
  )
}

export async function stripeNotice(req: Request, raw: string, env: ProviderEnv) {
  const values = (req.headers.get('stripe-signature') ?? '').split(',').map((s) => s.trim())
  const time = values.find((v) => v.startsWith('t='))?.slice(2)
  ensure(
    time && /^\d+$/.test(time) && Math.abs(Date.now() / 1000 - Number(time)) <= 300,
    '回调时间无效',
    400,
  )
  let valid = false
  for (const part of values.filter((v) => v.startsWith('v1=')).slice(0, 5)) {
    if (await verify(env.STRIPE_WEBHOOK_SECRET!, time + '.' + raw, part.slice(3))) valid = true
  }
  ensure(valid, '回调签名无效', 400)
  const event = object(JSON.parse(raw))
  ensure(event.livemode === (env.PAYMENT_TEST_MODE !== 'true'), '支付环境不匹配', 400)
  ensure(!event.account && !event.context, '不支持关联商户回调', 400)
  const row = object(object(event.data).object)

  if (event.type === 'refund.created' || event.type === 'refund.updated') {
    if (row.status !== 'succeeded') return null
    ensure(row.currency === 'usd', '退款币种不匹配', 400)
    return { trade: string(row.payment_intent), total: row.amount, refund: true }
  }
  if (
    event.type !== 'checkout.session.completed' &&
    event.type !== 'checkout.session.async_payment_succeeded'
  )
    return null
  if (row.payment_status !== 'paid') return null
  ensure(row.mode === 'payment' && row.currency === 'usd', '订单参数无效', 400)
  return {
    trade: string(row.payment_intent),
    session: string(row.id),
    number: string(row.client_reference_id),
    total: row.amount_total,
    refund: false,
  }
}

// 浏览器只触发查单。会话编号由 D1 提供，核对支付意图与原始扣款后才补发。
export async function lookupStripe(
  env: ProviderEnv,
  sessionId: string,
  orderId: string,
  amount: number,
) {
  const url = new URL(
    'https://api.stripe.com/v1/checkout/sessions/' + encodeURIComponent(sessionId),
  )
  url.searchParams.append('expand[]', 'payment_intent.latest_charge')
  const response = await fetch(url, {
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Stripe-Version': stripeVersion },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw gatewayError(response.status)
  const session = object(await response.json())
  ensure(
    session.id === sessionId &&
      session.client_reference_id === orderId &&
      session.mode === 'payment' &&
      session.livemode === (env.PAYMENT_TEST_MODE !== 'true') &&
      session.currency === 'usd' &&
      session.amount_total === amount,
  )
  if (session.payment_status !== 'paid') return null
  const intent = object(session.payment_intent)
  const charge = object(intent.latest_charge)
  ensure(
    intent.status === 'succeeded' &&
      intent.amount_received === amount &&
      intent.currency === 'usd' &&
      object(intent.metadata).orderId === orderId,
  )
  ensure(
    charge.paid === true &&
      charge.payment_intent === intent.id &&
      charge.currency === 'usd' &&
      charge.amount === amount &&
      charge.amount_refunded === 0 &&
      charge.disputed === false,
  )
  return string(intent.id)
}

export async function expireStripe(env: ProviderEnv, sessionId: string, orderId: string) {
  const session = await post(
    'https://api.stripe.com/v1/checkout/sessions/' + encodeURIComponent(sessionId) + '/expire',
    {
      Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY,
      'Stripe-Version': stripeVersion,
      'Idempotency-Key': 'expire-' + orderId,
    },
    new URLSearchParams(),
  )
  ensure(
    session.id === sessionId &&
      session.client_reference_id === orderId &&
      session.livemode === (env.PAYMENT_TEST_MODE !== 'true') &&
      session.status === 'expired' &&
      session.payment_status === 'unpaid',
    'close_failed',
    409,
  )
}

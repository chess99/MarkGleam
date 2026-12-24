// Adapted from TenonBox for MarkGleam Pages and D1. See LICENSE and NOTICE.
import type { Env } from '../env'
import type { CheckResult } from './checkout-status'
import { ensure, gatewayError, https, object, post, string, verify } from './http'

const creemBase = (env: Env) =>
  env.PAYMENT_TEST_MODE === 'true' ? 'https://test-api.creem.io/v1/' : 'https://api.creem.io/v1/'

const creemMode = (env: Env) => (env.PAYMENT_TEST_MODE === 'true' ? 'test' : 'prod')

async function creemRead(env: Env, path: string) {
  const response = await fetch(creemBase(env) + path, {
    redirect: 'error',
    headers: { 'x-api-key': env.CREEM_API_KEY! },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw gatewayError(response.status)
  return object(await response.json())
}

export async function creem(
  env: Env,
  row: { id: string; amount: number; email?: string },
  back: string,
) {
  const session = await post(
    creemBase(env) + 'checkouts',
    { 'x-api-key': env.CREEM_API_KEY! },
    {
      request_id: row.id,
      product_id: env.CREEM_PRODUCT_ID!,
      custom_price: row.amount,
      units: 1,
      success_url: back,
      ...(row.email ? { customer: { email: row.email } } : {}),
    },
  )
  const id = string(session.id)
  const url = https(session.checkout_url)
  ensure(url.hostname === 'creem.io' || url.hostname.endsWith('.creem.io'))
  return { id, url: url.href }
}

export async function creemNotice(req: Request, raw: string, env: Env) {
  const signature = req.headers.get('creem-signature') ?? ''
  ensure(await verify(env.CREEM_WEBHOOK_SECRET!, raw, signature), '回调签名无效', 400)
  const event = object(JSON.parse(raw))
  const row = object(event.object)
  const expectedMode = creemMode(env)

  if (event.eventType === 'refund.created') {
    if (row.status !== 'succeeded') return null
    const tx = object(row.transaction)
    if (tx.mode !== undefined) ensure(tx.mode === expectedMode, '支付环境不匹配', 400)
    if (tx.status !== 'refunded' || tx.amount_paid !== tx.refunded_amount) return null
    ensure(tx.currency === 'USD' && typeof tx.amount === 'number', '退款金额无效', 400)
    return { trade: string(tx.id), total: tx.amount, refund: true as const }
  }

  if (event.eventType !== 'checkout.completed') return null
  if (row.subscription) return null
  if (row.mode !== undefined) ensure(row.mode === expectedMode, '支付环境不匹配', 400)
  const order = object(row.order)
  ensure(
    order.status === 'paid' &&
      order.currency === 'USD' &&
      typeof order.amount === 'number' &&
      order.amount_paid === order.amount_due &&
      typeof order.amount_paid === 'number' &&
      order.amount_paid >= order.amount &&
      !row.discount &&
      !order.discount &&
      !order.discount_amount,
    '订单参数无效',
    400,
  )
  return {
    trade: string(order.transaction),
    session: string(row.id),
    number: string(row.request_id),
    total: order.amount,
    refund: false as const,
  }
}

export async function lookupCreem(
  env: Env,
  sessionId: string,
  orderId: string,
  amount: number,
): Promise<CheckResult> {
  const expectedMode = creemMode(env)
  const p = await creemRead(env, 'checkouts?checkout_id=' + encodeURIComponent(sessionId))
  ensure(p.id === sessionId && p.request_id === orderId && p.mode === expectedMode)
  if (p.status === 'expired') return { status: 'closed' }
  if (p.status !== 'completed') return { status: 'pending' }
  const order = object(p.order)
  ensure(
    !p.subscription &&
      !p.discount &&
      !order.discount &&
      !order.discount_amount &&
      order.currency === 'USD' &&
      order.amount === amount &&
      order.amount_paid === order.amount_due &&
      Number.isSafeInteger(order.amount_paid) &&
      Number(order.amount_paid) >= amount,
  )
  if (order.status !== 'paid') return { status: 'pending' }
  const txId = string(order.transaction)
  const tx = await creemRead(env, 'transactions?transaction_id=' + encodeURIComponent(txId))
  ensure(
    tx.id === txId &&
      tx.mode === expectedMode &&
      tx.currency === 'USD' &&
      tx.order === string(order.id) &&
      tx.amount === amount &&
      tx.amount_paid === order.amount_paid,
  )
  if (tx.status !== 'paid' || (tx.refunded_amount != null && tx.refunded_amount !== 0))
    return { status: 'pending' }
  return { status: 'paid', trade: txId }
}

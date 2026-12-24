// Adapted from TenonBox for MarkGleam Pages and D1. See LICENSE and NOTICE.
import type { Env } from '../env'
import { orderTotals, checkTransaction, fullRefund } from './creem-amounts'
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

function checkProduct(session: Record<string, unknown>, env: Env) {
  const product = typeof session.product === 'string' ? session.product : object(session.product).id
  ensure(
    product === env.CREEM_PRODUCT_ID &&
      session.mode === creemMode(env) &&
      !session.subscription &&
      (session.units === undefined || session.units === 1),
    '商品或环境不匹配',
    409,
  )
  if (typeof session.product !== 'string') {
    const item = object(session.product)
    ensure(item.currency === 'USD' && item.billing_type === 'onetime', '商品币种或类型错误', 409)
  }
}

function paidOrder(session: Record<string, unknown>, env: Env) {
  const order = object(session.order)
  ensure(
    session.status === 'completed' &&
      order.status === 'paid' &&
      !session.discount &&
      order.product === env.CREEM_PRODUCT_ID &&
      order.type === 'onetime',
    '订单参数无效',
    400,
  )
  return order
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
  // 创建接口也可能只返回 product_id。此处仅取得跳转链接，发放权益仍需完整的回执或查询凭据。
  checkProduct(
    {
      ...session,
      product: session.product ?? session.product_id,
      mode: session.mode ?? creemMode(env),
    },
    env,
  )
  ensure(
    (session.request_id === undefined || session.request_id === row.id) &&
      session.status === 'pending' &&
      (session.custom_price === undefined || session.custom_price === row.amount),
    '创建结账会话失败',
    409,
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
    if (!fullRefund(row, tx, expectedMode)) return null
    const trade = string(tx.id)
    // 交易号在已支付订单中唯一。外币退款需要同时核对商品原单及换汇明细。
    if (row.order) {
      const order = object(row.order)
      const totals = checkTransaction(order, tx, expectedMode)
      const linked = row.checkout ? object(row.checkout) : null
      if (linked) {
        checkProduct(linked, env)
        ensure(order.product === env.CREEM_PRODUCT_ID && order.type === 'onetime', 'mismatch', 409)
      }
      return {
        trade,
        total: totals.price,
        refund: true as const,
        session: linked ? string(linked.id) : undefined,
        number: linked?.request_id ? string(linked.request_id) : undefined,
      }
    }
    ensure(
      tx.currency === 'USD' &&
        typeof tx.amount === 'number' &&
        Number.isSafeInteger(tx.amount) &&
        tx.amount > 0 &&
        Number(tx.amount_paid) >= tx.amount,
      '退款缺少原单',
      409,
    )
    return { trade, total: tx.amount, refund: true as const }
  }
  if (event.eventType !== 'checkout.completed') return null
  checkProduct(row, env)
  const order = paidOrder(row, env)
  const { price } = orderTotals(order, expectedMode)
  return {
    trade: string(order.transaction),
    session: string(row.id),
    number: string(row.request_id),
    total: price,
    refund: false as const,
  }
}

export async function lookupCreem(
  env: Env,
  sessionId: string,
  orderId: string,
  amount: number,
): Promise<CheckResult | { status: 'refunded'; trade: string }> {
  const p = await creemRead(env, 'checkouts?checkout_id=' + encodeURIComponent(sessionId))
  ensure(p.id === sessionId && p.request_id === orderId, 'session', 409)
  checkProduct(p, env)
  if (p.status === 'expired') return { status: 'closed' }
  if (p.status === 'processing') return { status: 'awaiting-notice' }
  if (p.status === 'pending' && (!p.order || object(p.order).status === 'pending'))
    return { status: 'pending' }
  ensure(p.status === 'completed', '未知结账状态', 409)
  if (!p.order || object(p.order).status !== 'paid') return { status: 'awaiting-notice' }
  const order = paidOrder(p, env)
  ensure(order.amount === amount, 'mismatch', 409)
  const trade = string(order.transaction)
  const tx = await creemRead(env, 'transactions?transaction_id=' + encodeURIComponent(trade))
  const totals = checkTransaction(order, tx, creemMode(env))
  if (tx.status === 'refunded' && tx.refunded_amount === totals.paid)
    return { status: 'refunded', trade }
  if (
    tx.status === 'partialRefund' &&
    Number.isSafeInteger(tx.refunded_amount) &&
    Number(tx.refunded_amount) > 0 &&
    Number(tx.refunded_amount) < totals.paid
  )
    return { status: 'paid', trade }
  if (tx.status !== 'paid' || (tx.refunded_amount != null && tx.refunded_amount !== 0))
    return { status: 'awaiting-notice' }
  return { status: 'paid', trade }
}

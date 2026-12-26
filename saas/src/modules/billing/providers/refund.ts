import type { Context, DomainState } from '../../../domain/model.ts'
import type { Order, RefundPeriod, StripeRefundRecord } from '../domain/model.ts'
import { confirmProviderRefund } from '../domain/commerce.ts'
import { canSettle } from '../domain/fulfillment.ts'
import { ensure } from '../../../providers/http.ts'

export type RefundAction = 'record' | 'check' | 'submit'
export function refundInput(input: Record<string, unknown>) {
  const { orderId, action, period } = input
  ensure(Object.keys(input).every(k => ['orderId', 'action', ...(action === 'submit' ? ['period'] : [])].includes(k)) &&
    typeof orderId === 'string' && orderId.trim().length && orderId.length <= 128 &&
    (action === 'check' || action === 'record' || action === 'submit') &&
    (action !== 'submit' || period === 'keep' || period === 'withdraw'), '无效的退款请求', 400)
  return { orderId, action, period: period === 'withdraw' ? 'withdraw' : 'keep' } as const
}

export function merchantRefundEffects(order: Order) {
  return canSettle(order)
}

// 仅在同一商户、原始金额和交易已由独立查单核实后，才可能重送原幂等键。
// 窗口始终从首次提交算起，留出时钟偏差和网关超时余量。Creem 缺少可验证的请求幂等键。
function retryable(order: Order, record: StripeRefundRecord | undefined, now: number) {
  const request = record?.request
  if (!request || record.state !== 'unknown' || record.observedRefund || order.status !== 'paid') return false
  const provider = order.reference?.split(':', 1)[0]
  const hours = provider === 'paypal' ? 5 : ['stripe', 'alipay', 'wechat'].includes(provider ?? '') ? 23 : 0
  return hours > 0 && merchantRefundEffects(order) && now - (request.lastAttemptAt ?? request.at) >= 60_000 &&
    now >= request.at && now - request.at < hours * 3_600_000
}

export function refundStatus(order: Order, now: number) {
  const record = order.stripeRefund ?? order.checkout?.refund
  return { orderId: order.id, local: order.status, amount: order.checkout?.refund?.gross ?? order.amount,
    currency: order.currency ?? 'USD', recurring: order.interval !== 'once', effectsAvailable: merchantRefundEffects(order),
    state: record?.state ?? 'unverified', checkedAt: record?.checkedAt, submittedAt: record?.request?.at,
    period: record?.request?.period, charge: record?.charge, refundId: record?.refundId,
    reply: record?.reply, effects: record?.effects, retryable: retryable(order, record, now) }
}

type Evidence = Pick<StripeRefundRecord, 'account' | 'charge' | 'state' | 'refundId'> & { gross: number }

// 渠道专属代码负责核验和外部调用；并发版本检查后统一更新凭据、占用提交权、确认权益。
export function applyRefund(s: DomainState, ctx: Context, order: Order, evidence: Evidence,
                            action: RefundAction, period: RefundPeriod, issueKey: () => string) {
  const prior = order.stripeRefund ?? order.checkout?.refund
  const record = {
    ...prior, ...evidence, revision: (prior?.revision ?? 0) + 1, checkedAt: ctx.now,
    observedRefund: !!prior?.observedRefund || evidence.state !== 'none',
  }
  if (evidence.state === 'none') {
    if (prior?.observedRefund) record.state = 'review'
    // 交易暂未出现退款不能抹掉已收到的拒绝或处理中回执。
    else if (prior?.request) record.state = prior.reply ? prior.state : 'unknown'
  } else delete record.reply
  if (order.reference?.startsWith('stripe:')) order.stripeRefund = record
  else order.checkout!.refund = record
  if (order.status !== 'paid' || !merchantRefundEffects(order)) return
  if (record.state === 'succeeded') confirmProviderRefund(s, order, ctx.now, record)
  if (action !== 'submit' || evidence.state !== 'none') return
  if (record.request) {
    if (!retryable(order, record, ctx.now)) return
    ensure(record.request.period === period, '退款请求参数与首次提交不符', 409)
    record.request = { ...record.request, lastAttemptAt: ctx.now }
  } else {
    if (record.state !== 'none') return
    record.request = { key: issueKey(), actor: ctx.user!.id, at: ctx.now, period }
    record.state = 'unknown'
  }
  return record.request.key
}

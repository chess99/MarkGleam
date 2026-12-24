import { product } from '../product.ts'
import { check, log, mine, owned, requireItem } from "./model.ts"
import { applyPromotion, matchPromotion, type AcceptedPromotion } from "./promotions.ts"
import { catalog, checkQuote } from "./catalog.ts"
import type { DomainState, Order } from "./model.ts"
import { affiliate } from "./affiliate.ts" // @only affiliate
import { expire } from "./credits.ts"
import { fulfill } from "./fulfillment.ts"

export function subscription(s: DomainState, userId: string, now: number) {
  const current = s.subscriptions.find(sub => sub.userId === userId)
  if (!current) return null
  const status = current.expiresAt <= now ? "expired" : current.canceledAt !== undefined ? "canceled" : "active"
  const { stripeId, providerBinding, ...data } = current
  return { ...data, status, automatic: !!(stripeId || providerBinding), ...(stripeId ? { provider:'stripe' } : providerBinding ? {provider:providerBinding.provider} : {}), cancelRequested: current.canceledAt !== undefined }
}

export function checkout(s: DomainState, userId: string, now: number, planId: string, renew: boolean,
                         prices: Record<string, number> | undefined, expected: Parameters<typeof checkQuote>[1] & AcceptedPromotion) {
  const plan = requireItem(catalog(s, prices).find(p => p.id === planId && p.enabled))
  if (product.lifetime) {
    check(planId === product.lifetime.id && !renew, '此商品不支持续订', 409)
    const orders = mine(s.orders,userId).filter(o => o.planId === planId)
    check(!orders.some(o => o.status === 'paid'), '已拥有永久权益', 409)
    const pending = orders.find(o => o.status === 'pending')
    if (pending) {
      const discount = pending.promotion
      checkQuote(discount ? {...pending, amount:discount.listPrice, cnyPrice:discount.listCnyPrice} : pending, expected)
      matchPromotion(pending, expected)
      return pending
    }
  }
  // 可重复购买的积分包只在渠道已确认处理中的窗口复用同一笔订单。
  const processing = mine(s.orders, userId).find(o => o.planId === planId && o.status === "pending" && o.checkout?.processing)
  if (processing && plan.interval === "once") {
    const promotion = processing.promotion
    checkQuote(promotion ? {...processing, amount:promotion.listPrice, cnyPrice:promotion.listCnyPrice} : processing, expected)
    matchPromotion(processing, expected)
    return processing
  }
  const row: Order = {
    ...owned(userId, now), planId, planName: plan.name, credits: plan.credits, amount: plan.price, currency: "USD", ...(plan.cnyPrice && { cnyPrice: plan.cnyPrice }),
    interval: plan.interval, status: "pending",
  }
  if (plan.interval !== "once") {
    const sub = subscription(s, userId, now)
    check(!sub?.automatic || (sub.cancelRequested && sub.expiresAt <= now), "请先停止自动续费并等待本期结束", 409)
    const pending = mine(s.orders, userId).find(o => o.interval !== "once" && o.status === "pending")
    if (pending) {
      check(pending.planId === planId, "已有其他订阅订单待支付", 409)
      const applied = pending.promotion
      checkQuote(applied ? {...pending, amount:applied.listPrice, cnyPrice:applied.listCnyPrice} : pending, expected)
      matchPromotion(pending, expected)
      return pending
    }
    if (sub && sub.expiresAt > now) {
      check(renew && sub.planId === planId, "订阅尚未到期，请使用续费入口", 409)
      check(!s.orders.some(o => o.subscriptionId === sub.id && o.status === "paid" && o.periodStart! > now),
        "本周期已续费", 409)
      row.subscriptionId = sub.id
      row.periodStart = sub.expiresAt
    }
  }
  checkQuote(row, expected)
  if (expected.promoCode) applyPromotion(s,row,expected.promoCode,now)
  matchPromotion(row,expected)
  s.orders.unshift(row)
  log(s, userId, now, { kind: 'order.created', resourceId: row.id }, `创建 ${plan.name} 订单`)
  return row
}

export function pay(s: DomainState, order: Order, now: number, reference: string) {
  if (order.reference === reference) return {}
  // 收银台可能在本地取消后才发来有效的支付凭据。沙盒付款入口仍只接受待付款订单。
  check(order.status === "pending" || (order.status === 'canceled' && order.checkout?.provider === 'creem' &&
    reference.startsWith('creem:')), "订单已结算", 409)
  check(!s.orders.some(o => o.reference === reference), "支付凭证已使用", 409)
  order.paidAt = now
  order.status = "paid"
  order.reference = reference
  fulfill("paid", s, order, now)
  if (!order.credits) log(s, order.userId, now, { kind: 'order.paid', resourceId: order.id }, "订单已支付")
  s.events.push({ eventType: "order.paid", userId: order.userId, aggregateId: order.id, occurredAt: now,
    facts: { amount: order.amount, currency: order.currency ?? "USD", provider: order.checkout?.provider, actorId: order.userId, actorRole: 'customer' } })
  return {}
}

export function refund(s: DomainState, order: Order, now: number) {
  if (order.status === "refunded") return {}
  check(order.status === "paid", "仅已支付订单可退款", 409)
  order.status = "refunded"
  order.refundedAt = now
  fulfill("refunded", s, order, now)
  if (!order.credits) log(s, order.userId, now, { kind: 'order.refunded', resourceId: order.id }, "订单已退款")
  recordRefund(s, order, now)
  return {}
}

// 付款通知之前已收到全额退款。此单从未履约，不触发发货、扣回或佣金分配。
export function refundBeforeGrant(s: DomainState, order: Order, reference: string, now: number) {
  check((order.status === "pending" || order.status === "canceled") && !order.reference && !order.invoiceId && !order.checkout?.automatic &&
    !s.orders.some(o => o.reference === reference), "该订单或付款凭证已处理", 409)
  order.reference = reference
  order.paidAt = now
  order.refundedAt = now
  order.status = "refunded"
  // @module showcase
  const entry = s.submissions.find(item => item.orderId === order.id)
  if (entry?.status === "unpaid") entry.status = "rejected"
  // @end
  log(s, order.userId, now, {kind:"order.refunded", resourceId:order.id}, "此订单在开通前已全额退款")
  recordRefund(s, order, now)
}

function recordRefund(s: DomainState, order: Order, now: number) {
  s.events.push({ eventType: "order.refunded", userId: order.userId, aggregateId: order.id, occurredAt: now,
    facts: { amount: order.amount, currency: order.currency ?? "USD", provider: order.checkout?.provider, actorId: order.userId, actorRole: 'customer' } })
}

// 只在渠道全额退款已核实后调用，与订单、权益、佣金和通知同一事务提交。
export function confirmStripeRefund(s: DomainState, order: Order, now: number) {
  return confirmProviderRefund(s, order, now, order.stripeRefund)
}

export function confirmProviderRefund(s: DomainState, order: Order, now: number, proof: Order["stripeRefund"]) {
  check(proof?.state === "succeeded" && order.status === "paid", "退款未确认", 409)
  expire(s, now)
  const credits = s.batches.filter(b => b.orderId === order.id && !b.refunded).reduce((sum, b) => sum + b.remaining, 0)
  const pending = s.withdrawals.filter(w => w.userId === order.commission?.userId && w.status === "pending")
  const entry = s.submissions.find(item => item.orderId === order.id)
  refund(s, order, now)
  proof.effects = { credits, commission: order.commission?.amount ?? 0,
    period: order.subscriptionId ? proof.request?.period ?? "keep" : "none",
    rejectedWithdrawals: pending.filter(w => (w.status as string) === "rejected").length,
    showcase: entry?.status === "rejected" }
  // @module affiliate
  if (order.commission) {
    proof.effects.frozenCommission = (order.commission.availableAt ?? 0) > now
    // 提现按账户汇总；仅报告退款后尚待未来佣金抵扣的余额，不把某笔转账归因于此订单。
    proof.effects.futureOffset = Math.max(0, -affiliate(s, order.commission.userId, now).available)
  }
  // @end
}

export type Invoice = {
  orderId: string
  binding: string
  invoiceId: string
  stripeId?: string
  creemId?: string
  reference: string
  start: number
  end: number
  initial: boolean
  amount: number
  interval: string
}

// 只按已支付发票发放。首张沿用结账订单，其余账期各建一单。
// 迟到的旧账期可以补记，但不能缩短当前权益、覆盖取消标记或重复发放。
export function payInvoice(s: DomainState, bill: Invoice, now: number) {
  const first = requireItem(s.orders.find(o => o.id === bill.orderId))
  const provider = bill.creemId ? "creem" : "stripe"
  check(!!bill.creemId !== !!bill.stripeId, "订阅渠道绑定无效", 409)
  check(first.checkout?.provider === provider && first.checkout.automatic && first.checkout.key === bill.binding,
    "订阅和结账会话不符", 409)
  check(first.interval === bill.interval && first.interval !== "once" && first.amount === bill.amount,
    "订阅价格或间隔不符", 409)
  check(bill.start < bill.end && bill.start <= now + 300000, "账期不正确", 409)
  const replay = s.orders.find(o => o.invoiceId === bill.invoiceId)
  if (replay) {
    check(replay.reference === bill.reference && replay.periodStart === bill.start &&
      replay.periodEnd === bill.end && first.subscriptionId === replay.subscriptionId, "发票与历史记录不符", 409)
    return
  }
  let sub = s.subscriptions.find(x => bill.creemId ? x.providerBinding?.id === bill.creemId && x.providerBinding.orderId === first.id : x.stripeId === bill.stripeId)
  const { userId, planId, interval, amount, credits } = first
  let order: Order
  if (bill.initial) {
    check(!sub && first.status === "pending", "首次付款已处理", 409)
    sub = { ...owned(userId, now), planId, expiresAt: bill.end, ...(bill.creemId ? { providerBinding: {provider:"creem",id:bill.creemId,orderId:first.id} } : {stripeId:bill.stripeId}) }
    s.subscriptions.unshift(sub)
    order = first
  } else {
    check(sub && sub.id === first.subscriptionId, "首期支付尚未确认", 409)
    check(!s.orders.some(o => o.subscriptionId === first.subscriptionId && o.periodStart! < bill.end && o.periodEnd! > bill.start),
      "订阅账期重叠", 409)
    order = { ...owned(userId, now), planId, planName: first.planName, interval, amount, credits, status: "pending" }
    s.orders.unshift(order)
    sub.expiresAt = Math.max(sub.expiresAt, bill.end)
  }
  if (bill.creemId) {
    // 保留首期会话，续期按本期交易凭证核对。不要复制首期退款记录。
    order.checkout = { ...first.checkout, refund:undefined, creemSubscription:bill.creemId, sourceOrderId:first.id }
  }
  order.invoiceId = bill.invoiceId
  order.subscriptionId = sub.id
  order.periodStart = bill.start
  order.periodEnd = bill.end
  pay(s, order, now, bill.reference)
}

export function stopAutomatic(s: DomainState, stripeId: string, now: number) {
  const sub = s.subscriptions.find(x => x.stripeId === stripeId)
  check(sub, "首期支付尚未确认", 409)
  if (sub.canceledAt === undefined) {
    sub.canceledAt = now
    log(s, sub.userId, now, { kind: 'subscription.renewalStopped', resourceId: sub.id }, "Stripe 自动续费已关闭，本期权益保留至到期日", "已停止续费")
  }
}

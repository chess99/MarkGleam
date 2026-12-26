import { payInvoice, stopAutomatic } from "../domain/commerce.ts"
import { expire } from "../domain/credits.ts"
import { ensure, first, object, string } from '../../../providers/http.ts'
import { stripePost } from './gateway.ts'
import type { Mutate, ProviderEnv } from "../../../providers/types.ts"

// 固定事件版本，发票中使用 payment_intent 和 subscription_details.metadata。
export const stripeVersion = "2024-06-20"

export async function recurringEvent(type: unknown, row: Record<string, unknown>, mutate: Mutate) {
  if (type === "checkout.session.expired") {
    await mutate(s => {
      const order = s.orders.find(o => o.checkout?.provider === "stripe" && o.checkout.sessionId === string(row.id))
      if (order?.status === "pending") delete order.checkout
    }, { sessionId: string(row.id) })
    return
  }
  if (type === "customer.subscription.deleted" || type === "customer.subscription.updated") {
    if (type !== "customer.subscription.deleted" && row.cancel_at_period_end !== true) return
    if (!row.metadata || !object(row.metadata).tenonBinding) return
    await mutate((s, ctx) => stopAutomatic(s, string(row.id), ctx.now), { stripeId: string(row.id) })
    return
  }
  if (type !== "invoice.paid" || !row.subscription) return
  ensure(row.subscription_details, "请核对 Stripe 事件版本", 400)
  const metadata = object(object(row.subscription_details).metadata)
  if (!metadata.tenonBinding) return
  ensure(row.billing_reason === "subscription_create" || row.billing_reason === "subscription_cycle",
    "不支持该账单类型", 400)
  const lines = object(row.lines)
  ensure(Array.isArray(lines.data) && lines.data.length === 1 && !lines.has_more, "只支持单项订阅", 400)
  const line = first(lines.data)
  const price = object(line.price)
  const period = object(line.period)
  const recurring = object(price.recurring)
  ensure(row.status === "paid" && !row.paid_out_of_band && row.currency === "usd" &&
    typeof row.amount_paid === "number" && row.amount_paid === row.amount_due &&
    row.amount_paid === price.unit_amount && line.quantity === 1 && !line.proration &&
    recurring.interval_count === 1 && Number.isSafeInteger(period.start) && Number.isSafeInteger(period.end),
    "发票状态、周期或金额不正确", 400)
  const bill = {
    orderId: string(metadata.orderId), binding: string(metadata.tenonBinding),
    stripeId: string(row.subscription), invoiceId: string(row.id), reference: "stripe:" + string(row.payment_intent),
    start: Number(period.start) * 1000, end: Number(period.end) * 1000, amount: row.amount_paid,
    initial: row.billing_reason === "subscription_create", interval: string(recurring.interval),
  }
  await mutate((s, ctx) => {
    expire(s, ctx.now)
    payInvoice(s, bill, ctx.now)
  }, { orderId: bill.orderId, invoiceId: bill.invoiceId, stripeId: bill.stripeId, settlement: true })
}

export async function cancel(env: ProviderEnv, mutate: Mutate) {
  const id = await mutate((s, ctx) => {
    const sub = s.subscriptions.find(x => x.userId === ctx.user?.id)
    ensure(sub?.stripeId, "没有自动续费订阅", 409)
    return sub.canceledAt === undefined ? sub.stripeId : null
  }, { subscription: true })
  if (!id) return {}
  const result = await stripePost("https://api.stripe.com/v1/subscriptions/" + encodeURIComponent(id), {
    Authorization: "Bearer " + env.STRIPE_SECRET_KEY, "Idempotency-Key": "cancel:" + id,
    "Stripe-Version": stripeVersion,
  }, new URLSearchParams({ cancel_at_period_end: "true" }))
  ensure(result.id === id && result.cancel_at_period_end === true)
  await mutate((s, ctx) => stopAutomatic(s, id, ctx.now), { stripeId: id })
  return {}
}

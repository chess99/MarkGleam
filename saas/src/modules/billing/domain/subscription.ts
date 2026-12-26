import { failure } from '../../../contracts/messages.ts'
import type { Fulfillment } from "./fulfillment.ts"
import { check, owned, requireItem } from "../../../domain/model.ts"

// UTC 自然月，月末订阅在较短月份落到当月最后一天，下一周期恢复锚点日期。
function periodEnd(start: number, months: number, anchor: number) {
  const dt = new Date(start)
  dt.setUTCMonth(dt.getUTCMonth() + months + 1, 0)
  dt.setUTCDate(Math.min(dt.getUTCDate(), new Date(anchor).getUTCDate()))
  return dt.getTime()
}

export const subscription: Fulfillment = {
  id: "subscription",
  paid(s, order, now) {
    if (order.interval === "once" || order.invoiceId) return
    const { userId, planId } = order
    let sub = s.subscriptions.find(x => x.userId === userId)
    if (sub && sub.expiresAt > now) {
      check(sub.id === order.subscriptionId && order.periodStart === sub.expiresAt, failure('error.subscription.periodChanged'), 409)
    } else {
      sub = { ...owned(userId, now), planId, expiresAt: now }
      s.subscriptions.unshift(sub)
    }
    order.subscriptionId = sub.id
    order.periodStart = sub.expiresAt
    order.periodEnd = periodEnd(order.periodStart, order.interval === "month" ? 1 : 12, sub.createdAt)
    sub.expiresAt = order.periodEnd
    delete sub.canceledAt
  },
  refunded(s, order) {
    const record = order.stripeRefund ?? order.checkout?.refund
    if (!order.subscriptionId || (record?.state === "succeeded" && record.request?.period !== "withdraw")) return
    const sub = requireItem(s.subscriptions.find(x => x.id === order.subscriptionId))
    const periods = s.orders.filter(o => o.subscriptionId === sub.id && (o.status === "paid" ||
      (o.stripeRefund ?? o.checkout?.refund)?.effects?.period === "keep"))
    // 迟到的首期入账可能晚于历史账期结束。剩余权益以真实账期为准，不用本地建档时间延长。
    sub.expiresAt = periods.length ? periods.reduce((end, o) => Math.max(end, o.periodEnd!), 0) : Math.min(sub.createdAt, order.periodStart ?? sub.createdAt)
    for (const pending of s.orders) {
      if (pending.subscriptionId === sub.id && pending.status === "pending") pending.periodStart = sub.expiresAt
    }
  },
}

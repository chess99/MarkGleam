import { failure } from '../../../contracts/messages.ts'
import type { Fulfillment } from "../../billing/domain/fulfillment.ts"
import { check, day, log, mine, owned, requireItem, type DomainState } from '../../../domain/model.ts'
import type { Policy } from './model.ts'

import { bool, operation, str } from "../../../domain/operation.ts"

const policy = (s: DomainState): Policy => s.affiliatePolicy ??
  { mode: "all", firstN: 1, basisPoints: 2000, freezeDays: 0, minimum: 100 }

export const partnerOperations = [
  operation("user", "affiliate.portal", "本人渠道申请与专属链接", {}, {}, (s, {user}) => {
    const p = s.partners?.find(p => p.userId === user.id)
    return {
      application: p ? { id: p.id, status: p.status, reason: p.reason, note: p.note, reviewedAt: p.reviewedAt, createdAt: p.createdAt } : null,
      channels: mine(s.channels ?? [], user.id).map(({id,label,status,createdAt}) => ({id,label,status,createdAt})),
    }
  }, {read: true}),
  operation("user", "affiliate.apply", "申请渠道推广", { reason: str(400) }, {}, (s, {user, now}, a) => {
    const partners = s.partners ??= []
    const last = partners.find(p => p.userId === user.id)
    check(!last || last.status === "rejected", failure('error.partner.exists'), 409)
    // 退回后重提是新申请，原审核人、原因和时间作为历史保留。
    const application = { ...owned(user.id, Math.max(now, (last?.createdAt ?? 0) + 1)), reason: a.reason, status: "pending" as const }
    partners.unshift(application)
    return { id: application.id }
  }),
  operation("admin", "affiliate.review", "审核渠道推广申请", {id: str(), approve: bool}, { note: str(240) }, (s, {user, now}, a) => {
    const p = requireItem(s.partners?.find(x => x.id === a.id))
    check(p.status === "pending", failure('error.application.closed'), 409)
    check(p.userId !== user.id, failure('error.review.self'), 403)
    check(a.approve || a.note, failure('error.review.reasonRequired'))
    Object.assign(p, {status: a.approve ? "approved" : "rejected", reviewedAt: now, reviewerId: user.id, note: a.note})
    log(s, p.userId, now, { kind: a.approve ? 'partner.approved' : 'partner.rejected', resourceId: p.id }, undefined, 'title.partner')
    return { id: p.id, status: p.status }
  }, { browserOnly:true }),
  operation("user", "affiliate.channel", "为本人创建渠道链接", {label: str(60)}, {}, (s, {user, now}, a) => {
    check(s.partners?.some(p => p.userId === user.id && p.status === "approved"), failure('error.partner.unapproved'), 403)
    const channels = s.channels ??= []
    const own = mine(channels, user.id)
    check(own.length < 32 && !own.some(c => c.label === a.label), failure('error.channel.limit'), 409)
    const id = "CH-" + crypto.randomUUID().replaceAll("-", "").toUpperCase()
    channels.push({ ...owned(user.id, now), id, label: a.label, status: "active" })
    return { id }
  }),
  operation("user", "affiliate.channelState", "暂停或恢复本人渠道的新注册归因",
    {id: str(), active: bool}, {}, (s, {user}, a) => {
      const channel = requireItem(s.channels?.find(c => c.userId === user.id && c.id === a.id))
      channel.status = a.active ? "active" : "paused"
      return { id: channel.id, status: channel.status }
    }),
]

// 每笔提现按可用佣金顺序分摊，打款记录和对应订单分配一起提交。
export function allocatePayment(s: DomainState, payout: DomainState['withdrawals'][number], operatorId: string, now: number, reference?: string) {
  const payments = s.affiliatePayments ??= []
  const lines = s.allocations ??= []
  check(!payments.some(p => p.id === payout.id || (reference && p.reference === reference)), failure('error.payout.duplicate'), 409)
  const used = new Map<string, number>()
  for (const line of lines) used.set(line.orderId, (used.get(line.orderId) ?? 0) + line.amount)
  const eligible = s.payoutLots ?? s.orders.filter(o => o.status === "paid" && (o.currency ?? "USD") === "USD" &&
    o.commission?.userId === payout.userId && (o.commission.availableAt ?? 0) <= now)
    .sort((a,b) => (a.paidAt ?? 0) - (b.paidAt ?? 0) || a.id.localeCompare(b.id))
    .map(o => ({id:o.id, remaining:o.commission!.amount - (used.get(o.id) ?? 0)}))
  let need = payout.amount
  for (const o of eligible) {
    const n = Math.min(need, o.remaining)
    if (n > 0) { lines.push({id: crypto.randomUUID(), payoutId: payout.id, orderId: o.id, amount: n}); need -= n }
    if (!need) break
  }
  check(need === 0, failure('error.commission.insufficient'), 409)
  payments.push({id: payout.id, userId: payout.userId, operatorId, reference, createdAt: now})
}

function commissionTotals(s: DomainState, userId: string, now: number) {
  const invited = s.referrals.filter(r => r.invitedBy === userId).length
  let earned = 0, frozen = 0, pending = 0, paid = 0
  for (const { status, commission, currency } of s.orders) {
    if ((currency ?? "USD") !== "USD" || status !== "paid" || commission?.userId !== userId) continue
    if ((commission.availableAt ?? 0) > now) frozen += commission.amount
    else earned += commission.amount
  }
  for (const w of mine(s.withdrawals, userId)) {
    if (w.status === "pending") pending += w.amount
    if (w.status === "paid") paid += w.amount
  }
  return { invited, paid, pending, frozen, earned }
}

export function affiliate(s: DomainState, userId: string, now: number) {
  const { earned, ...totals } = s.affiliateTotals ?? commissionTotals(s, userId, now)
  return { ...totals, policy: policy(s), available: earned - totals.pending - totals.paid }
}

export const commission: Fulfillment = {
  id: "commission",
  paid(s, order, now) {
    const { userId } = order
    const inviter = s.referrals.find(r => r.userId === userId)?.invitedBy
    if (!inviter || (order.currency ?? "USD") !== "USD") return
    const rules = policy(s)
    // 已退款的消费仍占用首购名额，避免退款后重复获取奖励。按实际入账顺序计数。
    const ordinal = s.paidCount !== undefined ? s.paidCount + 1 : s.orders.filter(o => o.userId === userId && o.paidAt !== undefined &&
      (o.currency ?? "USD") === "USD").length
    const limit = rules.mode === "first" ? 1 : rules.mode === "firstN" ? rules.firstN : Infinity
    const amount = Math.floor(order.amount * rules.basisPoints / 10000)
    if (ordinal <= limit && amount) {
      order.commission = { userId: inviter, amount, availableAt: now + rules.freezeDays * day, basisPoints: rules.basisPoints,
        channelId: s.sources?.find(v => v.userId === userId)?.channelId }
      log(s, inviter, now, { kind: 'commission.accrued' }, { days: rules.freezeDays }, 'title.reward')
    }
  },
  refunded(s, order, now, effects) {
    if (!order.commission) return
    const { userId, amount, availableAt } = order.commission
    if (s.affiliateTotals) s.affiliateTotals[(availableAt ?? 0) > now ? 'frozen' : 'earned'] -= amount
    // 待支付申请按从新到旧撤销，已支付差额由今后的佣金冲抵。
    let { available } = affiliate(s, userId, now)
    for (const w of mine(s.withdrawals, userId)) {
      if (available >= 0) break
      if (w.status !== "pending") continue
      w.status = "rejected"
      if (effects) effects.rejectedWithdrawals++
      available += w.amount
      if (s.affiliateTotals) s.affiliateTotals.pending -= w.amount
      log(s, userId, now, { kind: 'withdrawal.canceled', resourceId: w.id }, undefined, 'title.withdrawal')
    }
    if (effects) {
      effects.commission = amount
      effects.frozenCommission = (availableAt ?? 0) > now
      effects.futureOffset = Math.max(0, -available)
    }
    log(s, userId, now, { kind: 'commission.reversed' }, undefined, 'title.commission')
  },
}

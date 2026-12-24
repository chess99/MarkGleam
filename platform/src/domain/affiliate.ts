import type { Fulfillment } from "./fulfillment.ts"
import { check, day, log, mine, owned, requireItem, type DomainState } from "./model.ts"
import { policy } from "./catalog.ts"

import { bool, operation, str } from "./operation.ts"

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
    check(!last || last.status === "rejected", "已有申请或已通过审核", 409)
    // 退回后重提是新申请，原审核人、原因和时间作为历史保留。
    const application = { ...owned(user.id, Math.max(now, (last?.createdAt ?? 0) + 1)), reason: a.reason, status: "pending" as const }
    partners.unshift(application)
    return { id: application.id }
  }),
  operation("admin", "affiliate.review", "审核渠道推广申请", {id: str(), approve: bool}, { note: str(240) }, (s, {user, now}, a) => {
    const p = requireItem(s.partners?.find(x => x.id === a.id))
    check(p.status === "pending", "申请已处理", 409)
    check(p.userId !== user.id, "请另一位管理员审核本人申请", 403)
    check(a.approve || a.note, "请说明退回原因")
    Object.assign(p, {status: a.approve ? "approved" : "rejected", reviewedAt: now, reviewerId: user.id, note: a.note})
    log(s, p.userId, now, { kind: a.approve ? 'partner.approved' : 'partner.rejected', resourceId: p.id }, a.approve ? "渠道推广申请已通过" : "渠道推广申请已退回", "推广申请")
    return { id: p.id, status: p.status }
  }, { browserOnly:true }),
  operation("user", "affiliate.channel", "为本人创建渠道链接", {label: str(60)}, {}, (s, {user, now}, a) => {
    check(s.partners?.some(p => p.userId === user.id && p.status === "approved"), "需要先通过渠道审核", 403)
    const channels = s.channels ??= []
    const own = mine(channels, user.id)
    check(own.length < 32 && !own.some(c => c.label === a.label), "渠道已存在或达到 32 条上限", 409)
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

// 每笔提现仅分配一次；早期打款未记录订单归属，不回填虚假的历史明细。
export function allocatePayment(s: DomainState, payout: DomainState['withdrawals'][number], operatorId: string, now: number, reference?: string) {
  const payments = s.affiliatePayments ??= []
  const lines = s.allocations ??= []
  check(!payments.some(p => p.id === payout.id || (reference && p.reference === reference)), "打款凭据已登记", 409)
  const used = new Map<string, number>()
  for (const line of lines) used.set(line.orderId, (used.get(line.orderId) ?? 0) + line.amount)
  const eligible = s.orders.filter(o => o.status === "paid" && (o.currency ?? "USD") === "USD" &&
    o.commission?.userId === payout.userId && (o.commission.availableAt ?? 0) <= now)
    .sort((a,b) => (a.paidAt ?? 0) - (b.paidAt ?? 0) || a.id.localeCompare(b.id))
  let need = payout.amount
  for (const o of eligible) {
    const n = Math.min(need, o.commission!.amount - (used.get(o.id) ?? 0))
    if (n > 0) { lines.push({id: crypto.randomUUID(), payoutId: payout.id, orderId: o.id, amount: n}); need -= n }
    if (!need) break
  }
  check(need === 0, "可分配佣金不足", 409)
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
      log(s, inviter, now, { kind: 'commission.accrued' }, rules.freezeDays ? `推广佣金将在 ${rules.freezeDays} 天后解冻` :
        "受邀用户已付款，推广佣金已到账", "推广奖励")
    }
  },
  refunded(s, order, now) {
    if (!order.commission) return
    const { userId } = order.commission
    // 待支付申请按从新到旧撤销，已支付差额由今后的佣金冲抵。
    let { available } = affiliate(s, userId, now)
    for (const w of mine(s.withdrawals, userId)) {
      if (available >= 0) break
      if (w.status !== "pending") continue
      w.status = "rejected"
      available += w.amount
      log(s, userId, now, { kind: 'withdrawal.canceled', resourceId: w.id }, "退款后佣金不足，提现申请已撤销", "提现状态变更")
    }
    log(s, userId, now, { kind: 'commission.reversed' }, "受邀用户订单已退款，相关佣金已撤回", "佣金调整")
  },
}

import { membershipPlan } from "./catalog.ts"
import { grant } from "./credits.ts"
import { check, day, log, owned, requireItem, type DomainState } from "./model.ts"
import { int, operation, str } from "./operation.ts"

function noOverlap(s: DomainState, userId: string, now: number, except?: string) {
  check(!s.subscriptions.some(v => v.userId === userId && v.expiresAt > now) &&
    !s.memberships?.some(v => v.userId === userId && v.expiresAt > now), "已有有效订阅或赠送会员，无需叠加试用", 409)
  check(!s.trials?.some(v => v.userId === userId && v.id !== except &&
    (v.status === 'invited' && v.inviteUntil > now || v.status === 'active' && v.expiresAt! > now)), "已有未结束的试用或邀请", 409)
}

// 试用邀请无需注册新账户、绑定支付方式或创建订单；不能替另一人接受邀请。
export const trialActions = [
  operation("admin", "trial.invite", "向指定账户发出限期试用邀请", { userId: str(), planId: str(32), memberDays: int(30) }, {},
    (s, { user: issuer, users, now }, a) => {
      const user = requireItem(users.find(u => u.id === a.userId))
      noOverlap(s, user.id, now)
      const plan = membershipPlan(s, a.planId)
      const row = { ...owned(user.id, now), issuedBy: issuer.id, status: "invited" as const, planId: plan.id,
        name: plan.name, credits: plan.credits, memberDays: a.memberDays, inviteUntil: now + 7 * day }
      ;(s.trials ??= []).unshift(row)
      log(s, user.id, now, { kind: 'trial.invited', resourceId: row.id }, `收到 ${plan.name} 试用邀请，可到账单中领取`, "试用邀请")
      return { trialId: row.id }
    }),
  operation("user", "trial.accept", "接受本人账户上的试用邀请", { id: str() }, {}, (s, { now, user, machine }, a) => {
    check(!machine, "请用本人账户登录领取", 403)
    const row = requireItem(s.trials?.find(v => v.id === a.id && v.userId === user.id))
    check(row.status === 'invited' && row.inviteUntil > now, "邀请已结束", 409)
    noOverlap(s, user.id, now, row.id)
    row.status = 'active'; row.acceptedAt = now; row.expiresAt = now + row.memberDays * day
    if (row.credits) grant(s, user.id, now, row.credits, '邀请试用积分', row.expiresAt, undefined, row.id)
    log(s, user.id, now, { kind: 'trial.accepted', resourceId: row.id }, `已开始 ${row.name} 试用`, "试用已开始")
    return { trialId: row.id, expiresAt: row.expiresAt }
  }),
  operation("admin", "trial.revoke", "终止指定账户的邀请或试用，仅收回该试用未使用的可用积分",
    { userId: str(), id: str() }, {}, (s, { user, now }, a) => {
      const row = requireItem(s.trials?.find(v => v.id === a.id && v.userId === a.userId))
      check(row.status !== 'revoked', '邀请或试用已撤销', 409)
      let recovered = 0
      if (row.status === 'active' && row.credits) {
        const batch = requireItem(s.batches.find(b => b.id === row.id && b.userId === row.userId && !b.orderId))
        recovered = batch.remaining
        batch.remaining = 0
        // 已花的积分不追缴；现有预占任务仍可完成，失败释放时不再向到期批次退回。
        batch.expiresAt = Math.min(now, batch.expiresAt ?? now)
        if (recovered) s.ledger.unshift({ ...owned(row.userId, now), type: 'revoke', amount: -recovered,
          sourceId: row.id, reason: '终止试用，收回未使用积分' })
      }
      row.status = 'revoked'; row.revokedBy = user.id; row.revokedAt = now; row.recovered = recovered
      log(s, row.userId, now, { kind: 'trial.revoked', resourceId: row.id }, `试用邀请已撤销，收回 ${recovered} 点未使用积分`, "试用已撤销")
      return { trialId: row.id, recovered }
    }),
]

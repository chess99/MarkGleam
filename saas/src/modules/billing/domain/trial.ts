import { failure, message } from '../../../contracts/messages.ts'
import { checkPlanApproval, membershipPlan } from "./catalog.ts"
import { grant } from "./credits.ts"
import { check, day, log, owned, requireItem, type DomainState } from "../../../domain/model.ts"
import { int, operation, str } from "../../../domain/operation.ts"

function noOverlap(s: DomainState, userId: string, now: number, except?: string) {
  check(!s.subscriptions.some(v => v.userId === userId && v.expiresAt > now) &&
    !s.memberships?.some(v => v.userId === userId && v.expiresAt > now), failure('error.trial.alreadyMember'), 409)
  check(!s.trials?.some(v => v.userId === userId && v.id !== except &&
    (v.status === 'invited' && v.inviteUntil > now || v.status === 'active' && v.expiresAt! > now)), failure('error.trial.active'), 409)
}

function auditSuffix(result: unknown) {
  if (result && typeof result === 'object' && 'trialId' in result && typeof result.trialId === 'string') return result.trialId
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
      log(s, user.id, now, { kind: 'trial.invited', resourceId: row.id }, { name: plan.name }, 'title.invite')
      return { trialId: row.id }
    }, { auditSuffix, checkApproval:checkPlanApproval }),
  operation("user", "trial.accept", "接受本人账户上的试用邀请", { id: str() }, {}, (s, { now, user, machine }, a) => {
    check(!machine, failure('error.trial.ownerRequired'), 403)
    const row = requireItem(s.trials?.find(v => v.id === a.id && v.userId === user.id))
    check(row.status === 'invited' && row.inviteUntil > now, failure('error.trial.ended'), 409)
    noOverlap(s, user.id, now, row.id)
    row.status = 'active'; row.acceptedAt = now; row.expiresAt = now + row.memberDays * day
    if (row.credits) grant(s, user.id, now, row.credits, message('ledger.trial'), row.expiresAt, undefined, row.id)
    log(s, user.id, now, { kind: 'trial.accepted', resourceId: row.id }, { name: row.name }, 'title.trial')
    return { trialId: row.id, expiresAt: row.expiresAt }
  }, { auditSuffix }),
  operation("admin", "trial.revoke", "终止指定账户的邀请或试用，仅收回该试用未使用的可用积分",
    { userId: str(), id: str() }, {}, (s, { user, now }, a) => {
      const row = requireItem(s.trials?.find(v => v.id === a.id && v.userId === a.userId))
      check(row.status !== 'revoked', failure('error.trial.revoked'), 409)
      let recovered = 0
      if (row.status === 'active' && row.credits) {
        const batch = requireItem(s.batches.find(b => b.id === row.id && b.userId === row.userId && !b.orderId))
        recovered = batch.remaining
        batch.remaining = 0
        // 已花的积分不追缴；现有预占任务仍可完成，失败释放时不再向到期批次退回。
        batch.expiresAt = Math.min(now, batch.expiresAt ?? now)
        if (recovered) s.ledger.unshift({ ...owned(row.userId, now), type: 'revoke', amount: -recovered,
          sourceId: row.id, reason: message('ledger.trialRevoked') })
      }
      row.status = 'revoked'; row.revokedBy = user.id; row.revokedAt = now; row.recovered = recovered
      log(s, row.userId, now, { kind: 'trial.revoked', resourceId: row.id }, { amount: recovered }, 'title.revoked')
      return { trialId: row.id, recovered }
    }, { auditSuffix }),
]

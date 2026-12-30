import { failure, message } from '../../../contracts/messages.ts'
import { check, day, log, owned, requireItem } from '../../../domain/model.ts'
import { bool, int, operation, str } from '../../../domain/operation.ts'
import type { TenonModule } from '../../../domain/module.ts'
import { product } from '../../../product.ts'
import { checkPlanApproval, giveMembership, membershipPlan } from '../../billing/domain/catalog.ts'
import { grant } from '../../billing/domain/credits.ts'

function redemptionExposure(count: number, uses: number, amount: number, memberDays = 0) {
  const claims = count * uses
  return { claims, credits: claims * amount, memberDays: claims * memberDays, cap: 1_000_000, daysCap: 36_500 }
}

export const approvalQuote: NonNullable<TenonModule['approvalQuote']> = (s, name, input) => {
  if (name === "redeem.create") {
    const plan = input.planId ? membershipPlan(s, String(input.planId).trim()) : undefined
    return { ...(plan && { planId: plan.id, name: plan.name, interval: plan.interval }),
      credits: plan?.credits ?? Number(input.amount), policy: input.campaignPolicy ?? 'once',
      gross: redemptionExposure(Number(input.count ?? 1), Number(input.limit), plan?.credits ?? Number(input.amount), Number(input.memberDays ?? 0)) }
  }
}

// 记录系统生成的活动 ID 和枚举状态，兑换码本身不能进入审计或预览。
function auditSuffix(result: unknown) {
  if (!result || typeof result !== 'object' || !('campaignId' in result) || typeof result.campaignId !== 'string') return
  return result.campaignId + ('status' in result && (result.status === 'active' || result.status === 'paused') ? '.' + result.status : '')
}

export const actions = [
  operation("admin", "redeem.create", "批量创建积分码或限时会员码",
    { limit: int(100_000), days: int(3650) },
    { amount: int(), count: int(100), planId: str(32), memberDays: int(3650), expectedCredits: int(1_000_000, 0),
      creditDays: int(3650), campaignName: str(80), campaignPolicy: str(8, ['once', 'per-code']) }, (s, { now }, a) => {
      const count = a.count ?? 1
      const campaignId = count > 1 || a.campaignName || a.campaignPolicy ? crypto.randomUUID() : undefined
      if (product.lifetime) check(a.planId === product.lifetime.id && !a.creditDays, failure('error.redemption.lifetimeOnly'))
      check(a.amount ? !a.planId && !a.memberDays : a.planId && a.memberDays, failure('error.redemption.chooseBenefit'))
      const plan = a.planId ? membershipPlan(s, a.planId) : undefined
      check(a.expectedCredits === undefined || a.expectedCredits === (plan?.credits ?? a.amount), failure('error.redemption.quoteChanged'), 409)
      const gross = redemptionExposure(count, a.limit, plan?.credits ?? a.amount!, a.memberDays)
      check(gross.credits <= gross.cap && gross.memberDays <= gross.daysCap, failure('error.redemption.limit'), 400)
      if (campaignId) (s.redeemCampaigns ??= []).push({
        id: campaignId, name: a.campaignName ?? '', policy: a.campaignPolicy ?? 'once', status: 'active', createdAt: now,
      })
      const codes = Array.from({ length: a.count ?? 1 }, () => crypto.randomUUID().replaceAll("-", "").toUpperCase())
      const rows = codes.map(code => ({
        code, amount: plan?.credits ?? a.amount!, limit: a.limit, expiresAt: now + a.days * day, usedCount: 0,
        ...(campaignId && { campaignId }),
        ...(a.creditDays && { creditDays: a.creditDays }),
        ...(plan && { planId: plan.id, planName: plan.name, memberDays: a.memberDays }),
      }))
      s.codes.unshift(...rows)
      return { code: codes[0], ...(a.count && { codes }), ...(campaignId && { campaignId }) }
    }, { checkApproval:checkPlanApproval, auditSuffix, hidePreviewResult:true }),
  operation("admin", "redeem.campaignState", "设置兑换活动状态",
    { id: str(), status: str(6, ['active', 'paused']) }, {}, (s, _ctx, a) => {
      const campaign = requireItem(s.redeemCampaigns?.find(c => c.id === a.id))
      campaign.status = a.status
      return { campaignId: campaign.id, status: campaign.status }
    }, { auditSuffix }),
  operation("admin", "redeem.codeState", "单独停用或恢复一枚兑换码；不影响已领取的权益",
    { code: str(), active: bool }, {}, (s, { user, now }, a) => {
      const row = requireItem(s.codes.find(c => c.code === a.code.toUpperCase()))
      if (a.active) delete row.disabledAt
      else row.disabledAt ??= now
      log(s, user.id, now, { kind: a.active ? 'redemption.enabled' : 'redemption.disabled' }, { name: row.code.slice(-6) })
      return { active: row.disabledAt === undefined }
    }),
  operation("admin", "redeem.revoke", "撤销一笔有归属记录的兑换，仅收回其未使用积分和未履行会员时间",
    { code: str(), userId: str() }, {}, (s, { user, now }, a) => {
      const claim = requireItem(s.redeemClaims?.find(c => c.code === a.code.toUpperCase() && c.userId === a.userId))
      const rights = claim.rights
      check(rights, failure('error.redemption.unverified'), 409)
      if (rights.revokedAt !== undefined) return { recovered: rights.recovered ?? 0, removedMs: rights.removedMs ?? 0, alreadyRevoked: true }
      const entitlement = s.memberships?.find(m => m.id === rights.grantId && m.userId === claim.userId && m.source === "code")
      const lot = s.batches.find(b => b.id === rights.grantId && b.userId === claim.userId && !b.orderId)
      check(lot || entitlement?.credits === 0, failure('error.redemption.noGrant'), 409)
      const recovered = lot?.remaining ?? 0
      if (lot) {
        lot.remaining = 0
        lot.expiresAt = Math.min(now, lot.expiresAt ?? now)
      }
      if (recovered) s.ledger.unshift({ ...owned(claim.userId, now), type: "revoke", amount: -recovered,
        sourceId: rights.grantId, reason: message('ledger.revoke') })
      let removedMs = 0
      const member = entitlement
      if (member && member.startsAt !== undefined && member.expiresAt !== undefined && member.expiresAt > now) {
        let edge = member.expiresAt
        member.expiresAt = Math.max(member.startsAt, now)
        removedMs = edge - member.expiresAt
        // 只平移紧接在后且仍留有时长的同方案会员段，保留后来独立赠送或兑换的完整天数。
        const later = (s.memberships ?? []).filter(m => m.userId === claim.userId && m.id !== member.id &&
          m.planId === member.planId && m.startsAt !== undefined && m.expiresAt !== undefined && m.expiresAt > m.startsAt)
          .sort((a, b) => a.startsAt! - b.startsAt!)
        for (const row of later) {
          if (row.startsAt !== edge || row.expiresAt === undefined) continue
          edge = row.expiresAt
          row.startsAt -= removedMs
          row.expiresAt -= removedMs
        }
      }
      Object.assign(rights, { revokedAt: now, revokedBy: user.id, recovered, removedMs })
      log(s, claim.userId, now, { kind: 'redemption.revoked', resourceId: rights.grantId }, { amount: recovered }, 'title.redemption')
      return { recovered, removedMs }
    }),
  operation("user", "credits.redeem", "兑换积分或限时会员", { code: str() }, {}, (s, { user, now }, a) => {
    const row = requireItem(s.codes.find(c => c.code === a.code.toUpperCase()))
    check(row.disabledAt === undefined && row.expiresAt > now && row.usedCount < row.limit, failure('error.redemption.expired'), 409)
    check(!s.redeemClaims?.some(claim => claim.code === row.code && claim.userId === user.id), failure('error.redemption.used'), 409)
    const campaign = row.campaignId ? requireItem(s.redeemCampaigns?.find(c => c.id === row.campaignId)) : undefined
    check(!campaign || campaign.status === 'active', failure('error.redemption.paused'), 409)
    if (campaign?.policy === 'once') {
      const claims = s.redeemCampaignClaims ??= []
      check(!claims.some(c => c.campaignId === campaign.id && c.userId === user.id), failure('error.redemption.participated'), 409)
      claims.push({ campaignId: campaign.id, userId: user.id, code: row.code })
    }
    const grantId = crypto.randomUUID()
    if (row.planId) {
      check(row.memberDays && row.planName, failure('error.redemption.incomplete'), 409)
      giveMembership(s, user.id, now, row.planId, row.planName, row.amount, row.memberDays, "code", grantId, row.creditDays)
    } else {
      grant(s, user.id, now, row.amount, message('ledger.redeem'), row.creditDays ? now + row.creditDays * day : undefined, undefined, grantId)
      log(s, user.id, now, { kind: 'credits.redeemed', resourceId: grantId }, { amount: row.amount }, 'title.redeemed')
    }
    const receipts = s.redeemClaims ??= []
    receipts.push({ code: row.code, userId: user.id, claimedAt: now, rights: { grantId } })
    row.usedCount++
  }),
]

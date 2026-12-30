import { failure, message } from '../../../contracts/messages.ts'
import { enabled, product } from '../../../product.ts'
import { check, day, log, owned, requireItem } from "../../../domain/model.ts"
import type { Context, DomainState } from '../../../domain/model.ts'
import type { Plan } from './model.ts'
import { bool, int, operation, str } from "../../../domain/operation.ts"
import { grant } from "./credits.ts"
import { validPlanId } from '../contracts/catalog.ts'
import { defaults, plans } from '../../../site/catalog.ts'

export const settings = (s: DomainState) => s.signupSettings ?? { ...defaults, signupCredits: product.lifetime ? 0 : defaults.signupCredits }
export function catalog(s: DomainState, prices: Record<string, number> = {}): Plan[] {
  const single = product.lifetime
  const list: Plan[] = s.catalog ?? (single
    ? [{ id:single.id, name:single.name, price:single.price, credits: 0, interval: 'once', enabled: true }]
    : plans.map(p => ({ ...p, enabled: true })))
  return list.map(p => ({ ...p, cnyPrice: ((single && p.id === single.id ? undefined : p.cnyPrice) ?? prices[p.id]) || undefined }))
}

export function effectivePrices(s: DomainState, prices: Record<string, number>) {
  const result: Record<string, number> = {}
  for (const plan of catalog(s, prices)) {
    if (plan.enabled && plan.cnyPrice) result[plan.id] = plan.cnyPrice
  }
  if (enabled('showcase') && prices.submission) result.submission = prices.submission
  return result
}

// 只在审批新授权时复核在售状态。已付款订单的履约和退款不依赖当前货架。
export function checkPlanApproval(s: DomainState, quote: Record<string, unknown> | undefined) {
  if (quote?.planId) check(s.catalog?.some(plan => plan.id === quote.planId && plan.enabled), failure('error.quote.changed'), 409)
}

export function membershipPlan(s: DomainState, id: string) {
  const chosen = requireItem(catalog(s).find(p => p.enabled && p.id === id))
  check(chosen.interval !== "once" || chosen.id === product.lifetime?.id, failure('error.membership.recurringRequired'))
  return chosen
}

export function membership(s: DomainState, userId: string, now: number) {
  // 存储层将 SQL NULL 解码为缺省字段。永久赠送立即生效，不参与限时段的累加。
  const active = s.memberships?.filter(m => m.userId === userId && (m.expiresAt === undefined
    ? m.source === 'gift' && m.planId === product.lifetime?.id && m.credits === 0 && m.startsAt === m.createdAt
    : m.startsAt === undefined || m.expiresAt > m.startsAt))
    .sort((a, b) => (b.expiresAt ?? Infinity) - (a.expiresAt ?? Infinity) || b.createdAt - a.createdAt)[0]
  if (!active) return null
  const expiresAt = active.expiresAt ?? null
  return { ...active, expiresAt, status: expiresAt === null || expiresAt > now ? "active" as const : "expired" as const }
}

function giftLifetime(s: DomainState, userId: string, now: number, plan: Plan) {
  check(plan.id === product.lifetime?.id && plan.interval === 'once' && plan.credits === 0, failure('error.membership.lifetimeOnly'))
  const orders = s.orders.filter(o => o.userId === userId && o.planId === plan.id)
  check(!orders.some(o => o.status === 'paid') && membership(s, userId, now)?.expiresAt !== null,
    failure('error.membership.alreadyLifetime'), 409)
  check(!orders.some(o => o.status === 'pending'), failure('error.membership.pending'), 409)
  const row = { ...owned(userId, now), planId: plan.id, name: plan.name, source: 'gift', credits: 0, startsAt: now } as const
  s.memberships ??= []
  s.memberships.unshift(row)
  log(s, userId, now, { kind: 'membership.granted', resourceId: row.id }, { name: plan.name, lifetime: true }, 'title.membership')
  return { id: row.id, expiresAt: null }
}

export function giveMembership(s: DomainState, userId: string, now: number, planId: string, name: string, credits: number,
              days: number, source: "gift" | "code", batchId?: string, creditDays?: number) {
  const prior = membership(s, userId, now)
  check(prior?.expiresAt !== null, failure('error.membership.alreadyLifetime'), 409)
  check(!prior || prior.status === "expired" || prior.planId === planId, failure('error.membership.active'), 409)
  const startsAt = Math.max(now, prior?.expiresAt ?? now)
  const expiresAt = startsAt + days * day
  check(Number.isSafeInteger(expiresAt) && expiresAt <= 8.64e15, failure('error.membership.expiryRange'))
  const row = { ...owned(userId, now), ...(batchId && { id: batchId }), planId, name, credits, startsAt, expiresAt, source }
  s.memberships ??= []
  s.memberships.unshift(row)
  if (credits) grant(s, userId, now, credits, message(source === 'gift' ? 'ledger.gift' : 'ledger.membership'), creditDays ? now + creditDays * day : expiresAt, undefined, batchId)
  log(s, userId, now, { kind: source === 'gift' ? 'membership.granted' : 'membership.redeemed', resourceId: row.id }, { name, days, amount: credits }, 'title.membership')
  return { id: row.id, expiresAt }
}

// 只在新建订单和手动续订时调用。已创建订单、渠道自动续费回执与退款仍可结算。
export function requireSales(ctx: Context) {
  check(!ctx.salesPaused, failure('error.sales.paused'), 409)
}

export const expected = { expectedPrice: int(100_000_000), expectedCredits: int(1_000_000, 0),
  expectedCnyPrice: int(100_000_000, 0) }
export function checkQuote(order: { amount: number; currency?: string; credits: number; cnyPrice?: number },
                          input: { expectedPrice?: number; expectedCredits?: number; expectedCnyPrice?: number }) {
  check((input.expectedPrice === undefined || (order.currency !== "CNY" && input.expectedPrice === order.amount)) &&
    (input.expectedCredits === undefined || input.expectedCredits === order.credits) &&
    (input.expectedCnyPrice === undefined || input.expectedCnyPrice === (order.cnyPrice ?? 0)),
    failure('error.quote.changed'), 409)
}

export const catalogActions = [
  operation("admin", "billing.plan", "创建或更新商品，价格单位为分", {
    id: str(32), name: str(80), price: int(100_000_000), credits: int(1_000_000, 0),
    interval: str(8, ["month", "year", "once"]), enabled: bool,
  }, { cnyPrice: int(100_000_000, 0) }, (s, { user, now }, a) => {
    check(validPlanId(a.id), failure('error.plan.invalidId'))
    if (product.lifetime) check(a.id === product.lifetime.id && a.interval === 'once' && !a.credits && !a.cnyPrice,
      failure('error.plan.lifetimeRestricted'), 409)
    else check(a.credits > 0, failure('error.credits.positive'))
    s.catalog ??= catalog(s)
    const previous = s.catalog.find(p => p.id === a.id)
    check(!previous || previous.interval === a.interval, failure('error.plan.fixedInterval'), 409)
    const next = { ...a, interval: a.interval as Plan["interval"] }
    // 买断商品的人民币报价由渠道配置提供。历史写入的 0 也不能屏蔽当前配置。
    if (product.lifetime) {
      delete next.cnyPrice
      if (previous) delete previous.cnyPrice
    }
    if (previous) Object.assign(previous, next)
    else s.catalog.push(next)
    log(s, user.id, now, { kind: 'plan.updated', resourceId: a.id }, { name: a.id })
    return { id: a.id }
  }),
  operation("admin", "billing.settings", "调整注册赠送积分", {
    signupCredits: int(1_000_000, 0), signupDays: int(3650),
  }, {}, (s, { user, now }, a) => {
    check(!product.lifetime || !a.signupCredits, failure('error.signup.lifetimeCredits'))
    s.signupSettings = a
    log(s, user.id, now, { kind: 'settings.billing' })
  }),
  operation("admin", "billing.gift", "按 memberDays 赠送限时会员，买断商品可改用 lifetime=true 赠送永久会员", {
    userId: str(), planId: str(32),
  }, { memberDays: int(3650), lifetime: bool }, (s, { now, users }, a) => {
    const user = requireItem(users.find(u => u.id === a.userId))
    const plan = membershipPlan(s, a.planId)
    if (a.lifetime) {
      check(a.memberDays === undefined, failure('error.membership.duration'))
      return giftLifetime(s, user.id, now, plan)
    }
    check(a.memberDays !== undefined, failure('error.membership.duration'))
    return giveMembership(s, user.id, now, plan.id, plan.name, plan.credits, a.memberDays, "gift")
  }, { checkApproval: checkPlanApproval }),
]

// 只提取审批人核价所需的字段。不得带入兑换码、支付凭证或随机生成的内部 ID。
export function orderQuote(s: DomainState, input: Record<string, unknown>, result: unknown) {
  const id = result && typeof result === "object" && "orderId" in result ? result.orderId : input.orderId
  const row = requireItem(s.orders.find(o => o.id === id))
  return {
    planId: row.planId, name: row.planName, interval: row.interval, credits: row.credits,
    price: row.amount, currency: row.currency ?? "USD", cnyPrice: row.cnyPrice,
  }
}

export function approvalQuote(s: DomainState, name: string, input: Record<string, unknown>, result: unknown) {
  if (["billing.checkout", "billing.renew", "billing.pay", "billing.refund"].includes(name)) return orderQuote(s, input, result)
  if (name === "billing.gift" || name === "trial.invite") {
    const plan = membershipPlan(s, String(input.planId).trim())
    return { planId: plan.id, name: plan.name, interval: plan.interval, credits: plan.credits }
  }
  return undefined
}

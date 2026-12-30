import { catalog, settings, membership } from './catalog.ts'
import { subscription } from './commerce.ts'
import { product } from '../../../product.ts'
import { wallet } from './credits.ts'
import type { Order } from './model.ts'
import type { FirstPage } from '../../../domain/query.ts'
import { mine, type DomainState, type Context } from '../../../domain/model.ts'

// 本人订单按白名单投影。新增商户字段不会自动进入个人界面和机器查询。
export function publicOrder(row: Order) {
  const {id, userId, planId, planName, amount, cnyPrice, credits, interval, status, createdAt,
    paidAt, refundedAt, subscriptionId, periodStart, periodEnd, promotion, checkout} = row
  return {
    id, userId, planId, planName, amount, cnyPrice, credits, interval, status, createdAt,
    paidAt, refundedAt, subscriptionId, periodStart, periodEnd,
    promotion: promotion && {
      code:promotion.code, basisPoints:promotion.basisPoints, listPrice:promotion.listPrice, listCnyPrice:promotion.listCnyPrice,
    },
    currency: row.currency ?? 'USD',
    paymentProvider: checkout?.provider ?? (row.invoiceId && row.reference?.startsWith('stripe:') ? 'stripe' : undefined),
    paymentProcessing: status === 'pending' && checkout?.processing ? true : undefined,
    paymentMode: status === 'pending' ? checkout?.mode : undefined,
    manualRenewal: (!!subscriptionId || !!promotion) && status === 'pending',
  }
}

export function activeMembership(s: DomainState, id: string, now: number) {
  const current = membership(s, id, now)
  const trial = s.trials?.find(v => v.userId === id && v.status === 'active' && v.expiresAt! > now)
  if (!trial || current?.status === 'active' || s.subscriptions.some(v => v.userId === id && v.expiresAt > now)) return current
  return { id:trial.id, planId:trial.planId, name:trial.name, credits:trial.credits, expiresAt:trial.expiresAt!,
    createdAt:trial.acceptedAt!, source:'trial', status:'active' } as const
}

export function entitlement(order: Order | undefined, member: ReturnType<typeof activeMembership>) {
  if (order?.status === 'paid') return 'lifetime'
  if (member?.status !== 'active' || member.planId !== product.lifetime?.id) return 'free'
  if (member.expiresAt === null) return 'lifetime'
  return member.source === 'trial' ? 'trial' : 'member'
}

export function billingView(s: DomainState, ctx: Context, page: FirstPage, held: number) {
  const uid = ctx.user?.id ?? ''
  const {ledger, ...totals} = wallet(s,uid,ctx.now,held)
  const member = activeMembership(s,uid,ctx.now)
  return {
    lifetimeOrder: s.lifetimeOrder ? publicOrder(s.lifetimeOrder) : null,
    ...(product.lifetime && { entitlement: entitlement(s.lifetimeOrder, member) }),
    plans: catalog(s,ctx.providers?.cnyPrices).filter(plan => plan.enabled),
    ...settings(s),
    membership: member,
    ...totals,
    ledger: page('ledger',ledger),
    orders: page('orders',mine(s.orders,uid)).map(publicOrder),
    subscription: subscription(s,uid,ctx.now),
  }
}

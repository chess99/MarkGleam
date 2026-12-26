import { enabled } from '../product.ts'
import { domainModules } from './modules.ts'
import { historySize, mine, type Context, type DomainState } from './model.ts'
import type { FirstPage } from './query.ts'
import { catalog } from '../modules/billing/domain/catalog.ts'
import { billingView } from '../modules/billing/domain/view.ts'
import { creatorView } from '../modules/ai/domain/view.ts'
import { affiliateView } from '../modules/affiliate/domain/view.ts'
import { showcaseView } from '../modules/showcase/domain/view.ts'

export function adminView(s: DomainState, ctx: Context) {
  return {
    ...(enabled('billing') && {plans: catalog(s,ctx.providers?.cnyPrices)}),
    ...s.summary,
  }
}

// 每个模块只在启用时参与投影。未选的业务不会产生默认值、分页状态或空记录。
export function workspace(s: DomainState, ctx: Context) {
  const uid = ctx.user?.id ?? ''
  const hasMore: Record<string,boolean> = {}
  const page: FirstPage = (key, rows) => {
    hasMore[key] = rows.length > historySize
    return rows.slice(0,historySize)
  }
  const held = s.walletTotals?.reserved ?? domainModules.reduce((sum, module) =>
    sum + (module.creditHolds?.reserved(s,uid) ?? 0), 0)
  return {
    ...(enabled('billing') && billingView(s,ctx,page,held)),
    ...(enabled('ai') && creatorView(s,uid,page)),
    ...(enabled('affiliate') && affiliateView(s,uid,ctx.now,page)),
    ...(enabled('showcase') && showcaseView(s,uid,page)),
    ...(enabled('support') && {tickets: page('tickets',mine(s.tickets,uid))}),
    timeline: page('timeline',mine(s.timeline,uid)),
    unread: s.outbox.some(note => note.userId === uid && !note.read),
    notifications: page('notifications',mine(s.outbox,uid)),
    hasMore,
  }
}

export function view(s: DomainState, ctx: Context) {
  return {...workspace(s,ctx), ...(ctx.user?.role === 'admin' && {admin:adminView(s,ctx)})}
}

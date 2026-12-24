import { subscription } from "./commerce.ts" // @only billing
import { affiliate } from "./affiliate.ts" // @only affiliate
// @module billing
import { wallet } from "./credits.ts"
import { catalog, membership, settings } from "./catalog.ts"
// @end
import { costs } from "./model.ts" // @only ai
import { historySize, mine } from "./model.ts"
import type { Context, ConversationSummary, DomainState, Order } from "./model.ts"
import { conversations } from "./generation.ts" // @only ai
import type { HistoryKey } from "./queries.ts"
import { render } from "./render.ts" // @only ai

// @module billing
export function publicOrder({ reference, commission, checkout, invoiceId, stripeRefund, ...order }: Order) {
  return { ...order,
    ...(order.status === 'pending' && checkout?.processing && { paymentProcessing: true }),
    ...(checkout?.mode && order.status === "pending" && { paymentMode: checkout.mode }), currency: order.currency ?? "USD", paymentProvider: checkout?.provider ?? (invoiceId && reference?.startsWith("stripe:") ? "stripe" : undefined), manualRenewal: (!!order.subscriptionId || !!order.promotion) && order.status === "pending" }
}
// @end
export function adminView(s: DomainState, ctx: Context) {
  return {
    plans: catalog(s, ctx.providers?.cnyPrices), // @only billing
    ...s.summary,
  }
}

export function workspace(s: DomainState, { user, now, providers }: Context) {
  const uid = user?.id ?? ""
  type Section = HistoryKey | "conversations"
  const hasMore = {} as Record<Section, boolean>
  function page<T>(key: Section, rows: T[]) {
    hasMore[key] = rows.length > historySize
    return rows.slice(0, historySize)
  }
  // @module ai
  const chats: (ConversationSummary & { turns?: ReturnType<typeof render>[] })[] =
    s.conversationSummaries?.userId === uid ? s.conversationSummaries.items : conversations(mine(s.tasks, uid))
  // @end
  const { ledger, ...totals } = wallet(s, uid, now) // @only billing
  return {
    // @module billing
    lifetimeOrder: s.lifetimeOrder ? publicOrder(s.lifetimeOrder) : null,
    plans: catalog(s, providers?.cnyPrices).filter(p => p.enabled), ...settings(s),
    costs, // @only ai
    membership: (() => {
      const current = membership(s, uid, now)
      const trial = s.trials?.find(v => v.userId === uid && v.status === 'active' && v.expiresAt! > now)
      if (!trial || current?.status === 'active' || s.subscriptions.some(v => v.userId === uid && v.expiresAt > now)) return current
      return { id: trial.id, planId: trial.planId, name: trial.name, credits: trial.credits, expiresAt: trial.expiresAt!,
        createdAt: trial.acceptedAt!, source: 'trial', status: 'active' }
    })(),
    // @end
    // @module showcase
    showcase: s.submissions.filter(e => e.status === "approved").map(({ id, title, body, url, cover, createdAt }) =>
      ({ id, title, body, url, cover, createdAt })),
    // @end
    // @module billing
    ...totals, ledger: page("ledger", ledger),
    orders: page("orders", mine(s.orders, uid)).map(publicOrder),
    subscription: subscription(s, uid, now),
    // @end
    // @module ai
    tasks: page("tasks", mine(s.tasks, uid).filter(t => !t.conversationId)).map(render),
    conversations: page("conversations", chats),
    // @end
    tickets: page("tickets", mine(s.tickets, uid)), // @only support
    // @module affiliate
    referralCode: s.referrals.find(r => r.userId === uid)?.code ?? "",
    affiliate: affiliate(s, uid, now),
    withdrawals: page("withdrawals", mine(s.withdrawals, uid)),
    // @end
    submissions: page("submissions", mine(s.ownSubmissions ?? s.submissions, uid)), // @only showcase
    timeline: page("timeline", mine(s.timeline, uid)),
    notifications: page("notifications", mine(s.outbox, uid)),
    hasMore,
  }
}

export function view(s: DomainState, ctx: Context) {
  return {
    ...workspace(s, ctx),
    ...(ctx.user?.role === "admin" && { admin: adminView(s, ctx) }),
  }
}

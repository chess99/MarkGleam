import type { ProjectState } from './project.ts'
import { DomainError, failure, message, type Failure, type MessageParams, type NotificationTitle } from '../contracts/messages.ts'
import type { TimelineContext } from '../contracts/timeline.ts'
import { initialRedeem, type RedeemState } from '../modules/redeem/domain/model.ts'
import { initialBilling, type BillingState } from '../modules/billing/domain/model.ts'
import { initialAi, type AiState } from '../modules/ai/domain/model.ts'
import type { ContentState } from '../modules/content/domain/model.ts'
import { initialAffiliate, type AffiliateState } from '../modules/affiliate/domain/model.ts'
import { initialSupport, type SupportState } from '../modules/support/domain/model.ts'
import { initialShowcase, type ShowcaseState } from '../modules/showcase/domain/model.ts'

export type User = {
  avatarId?: string
  id: string
  email: string
  name: string
  role: "admin" | "user"
  verified: boolean
  createdAt: number
}
export type Context = { user: User | null; now: number; sandbox: boolean; salesPaused?: boolean; users: User[]; permissions?: string[]; machine?: boolean; providers?: { models: string[]; chatModels?: string[]; images: boolean; imageProviders?: string[]; replicate?: string[]; cnyPrices?: Record<string, number> } }
export { historySize } from '../contracts/pagination.ts'
export const day = 86_400_000
export type Owned = { id: string; userId: string; createdAt: number }

// Only opaque server-issued IDs, enumerated roles/channels and settled minor units may cross into chat notifications.
export type EventFacts = {
  actorId?: string; actorRole?: 'customer' | 'support' | 'agent'; orderId?: string
  amount?: number; currency?: 'USD' | 'CNY'; provider?: string
}
export type DomainEvent = {
  facts?: EventFacts
  userId: string
  aggregateId: string
  occurredAt: number
  eventType: "order.paid" | "order.refunded" | "auth.register" | "ticket.open" | "affiliate.withdraw" | "submission.create" | "approval.pending" | "ticket.reply"
}

// 这里只组合工作区记录类型。字段、默认值和业务操作归对应模块所有。
export type DomainState = ProjectState & BillingState & RedeemState & AiState & ContentState & AffiliateState & SupportState & ShowcaseState & {
  // 每次写事务单独收集，提交时转换为各渠道的投递记录。
  events: DomainEvent[]
  // 只读视图的汇总覆盖整个工作区，明细只保留最近一页。
  summary?: {
    funnel: { registered: number; generated: number; checkout: number; paid: number }
    overview: {
      days: { date: string; accounts: number; orders: number }[]
      tickets: number; approvals: number; submissions: number; withdrawals: number; deliveries: number
    }
  }
  timeline: (Owned & { body: string; context?: TimelineContext })[]
  outbox: (Owned & { title: string; body: string; read: boolean })[]
}

export function initial(): DomainState {
  return {
    ...initialBilling(),
    ...initialRedeem(),
    ...initialAi(),
    ...initialAffiliate(),
    ...initialSupport(),
    ...initialShowcase(),
    events: [], timeline: [], outbox: [],
  }
}

export function check(value: unknown, problem: string | Failure, status = 400): asserts value {
  if (value) return
  if (typeof problem === 'string') throw Object.assign(new Error(problem), { status })
  throw new DomainError(problem, status)
}
export function requireItem<T>(item: T | undefined): T {
  check(item, failure('error.record.notFound'), 404)
  return item
}
export function mine<T extends { userId: string }>(items: T[], userId: string) {
  return items.filter(x => x.userId === userId)
}
export function owned(userId: string, createdAt: number): Owned {
  return { id: crypto.randomUUID(), userId, createdAt }
}
export function log(s: DomainState, userId: string, now: number, context: TimelineContext,
                    params?: MessageParams, title?: NotificationTitle) {
  const body = message(context.kind, params)
  s.timeline.unshift({ ...owned(userId, now), body, context })
  if (title) s.outbox.unshift({ ...owned(userId, now), title: message(title), body, read: false })
}

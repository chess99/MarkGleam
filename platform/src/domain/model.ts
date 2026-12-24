import type { TimelineContext } from '../contracts/timeline.ts'
export type User = {
  avatarId?: string
  id: string
  email: string
  name: string
  role: "admin" | "user"
  verified: boolean
  createdAt: number
}
export type Context = { user: User | null; now: number; sandbox: boolean; users: User[]; permissions?: string[]; machine?: boolean; providers?: { models: string[]; chatModels?: string[]; images: boolean; imageProviders?: string[]; replicate?: string[]; cnyPrices?: Record<string, number> } }
export type Plan = {
  id: string
  name: string
  price: number
  credits: number
  interval: "once" | "month" | "year"
  enabled: boolean
  cnyPrice?: number
}
export type Policy = {
  mode: "first" | "firstN" | "all"
  firstN: number
  basisPoints: number
  freezeDays: number
  minimum: number
}
// @module billing
export const plans = [
  { id: "spark", name: "Spark", price: 900, credits: 100, interval: "once" },
  { id: "studio-month", name: "Studio", price: 1900, credits: 300, interval: "month" },
  { id: "studio-year", name: "Studio", price: 19000, credits: 3600, interval: "year" },
] as const
// @end
export const historySize = 20
export const submissionPrice = 500 // @only billing
export const costs: Record<Task["kind"], number> = { image: 4, text: 1, music: 6, video: 10 } // @only ai
export const day = 86_400_000
type Owned = { id: string; userId: string; createdAt: number }
export type RefundPeriod = "keep" | "withdraw"
export type StripeRefundRecord = {
  revision: number
  account: string
  charge: string
  checkedAt: number
  observedRefund?: boolean
  state: "none" | "unknown" | "pending" | "partial" | "failed" | "review" | "succeeded"
  refundId?: string
  request?: { key: string; actor: string; at: number; period: RefundPeriod }
  effects?: { credits: number; period: RefundPeriod | "none"; commission: number; frozenCommission?: boolean; futureOffset?: number; rejectedWithdrawals: number; showcase: boolean }
}
export type Promotion = { id: string; planId: string; basisPoints:number; startsAt:number; expiresAt:number; status:"active"|"paused"; createdAt:number }
export type Discount = { code:string; basisPoints:number; listPrice:number; listCnyPrice?:number }
export type Order = Owned & {
  promotion?: Discount
  planId: string
  planName?: string
  amount: number
  currency?: "USD" | "CNY"
  cnyPrice?: number
  credits: number
  interval: "once" | "month" | "year"
  status: "pending" | "paid" | "refunded" | "canceled"
  paidAt?: number
  refundedAt?: number
  stripeRefund?: StripeRefundRecord
  reference?: string
  checkout?: { processing?: true; stripeLocale?: "zh" | "en"; stripeEmail?: string; openedMerchant?: string; paidMerchant?: string; creemProduct?: string; creemSubscription?: string; sourceOrderId?: string; refund?: StripeRefundRecord & { gross: number }; provider: string; key: string; automatic: boolean; startedAt: number; sessionId?: string; url?: string; mode?: "h5" | "pc"; expiresAt?: number }
  subscriptionId?: string
  invoiceId?: string
  periodStart?: number
  periodEnd?: number
  commission?: { userId: string; amount: number; availableAt?: number; channelId?: string; basisPoints?: number }
}
export type Trial = Owned & {
  planId: string; name: string; credits: number; memberDays: number; inviteUntil: number
  issuedBy: string; status: "invited" | "active" | "revoked"
  acceptedAt?: number; expiresAt?: number; revokedAt?: number; revokedBy?: string; recovered?: number
}
export type Batch = Owned & {
  remaining: number
  spent: number
  expiresAt?: number
  orderId?: string
  refunded?: boolean
}
export type Task = Owned & {
  kind: "image" | "text" | "music" | "video"
  style: string
  prompt: string
  cost: number
  status: "pending" | "succeeded" | "failed"
  holds: { batchId: string; amount: number }[]
  finishedAt?: number
  error?: string
  output?: string
  chatModel?: string
  chatDraft?: string
  dispatchedAt?: number
  conversationId?: string
  provider?: string
  predictionId?: string
  progress?: string
  nextPollAt?: number
  pollingAt?: number
}
// @module ai
// 已派发但缺少可查询编号时，缩短等待时间且不再派发。
export const dispatchTimeout = 300_000
export const taskTimeout = 3_600_000
export function taskTimedOut(task: Task, now: number) {
  const limit = task.dispatchedAt !== undefined && !task.predictionId ? dispatchTimeout : taskTimeout
  return now - (task.dispatchedAt ?? task.createdAt) > limit
}
// @end

type Entry = Owned & {
  amount: number
  type: "grant" | "reserve" | "consume" | "release" | "expire" | "refund" | "revoke" | "deduct"
  reason: string
  sourceId: string
}
type Membership = Owned & {
  planId: string; name: string; credits: number; expiresAt: number; startsAt?: number; source: "gift" | "code"
}
// @module ai
export function taskResult({ id, status, error }: Task) {
  return { taskId: id, status, pending: status === "pending", ...(status === "failed" && error && { error }) }
}
// @end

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
export type ConversationSummary = {
  id: string; title: string; turnCount: number; createdAt: number; updatedAt: number
}
export type RedemptionClaim = {
  code: string; userId: string; claimedAt: number
  rights?: { grantId: string; revokedAt?: number; revokedBy?: string; recovered?: number; removedMs?: number }
}
export type DomainState = {
  conversationSummaries?: { userId: string; items: ConversationSummary[] }
  // 每次写事务单独收集，提交时转换为各渠道的投递记录。
  events: DomainEvent[]
  // 写事务只加载当前工作区的账本合计，当次流水在此基础上累加。
  openingBalance?: number
  paidCount?: number
  // 只读视图的汇总覆盖整个工作区，明细只保留最近一页。
  lifetimeOrder?: Order
  walletTotals?: { balance: number; reserved: number }
  affiliateTotals?: { invited: number; earned: number; frozen: number; pending: number; paid: number }
  summary?: {
    funnel: { registered: number; generated: number; checkout: number; paid: number }
    overview: {
      days: { date: string; accounts: number; orders: number }[]
      tickets: number; approvals: number; submissions: number; withdrawals: number; deliveries: number
    }
  }
  promotions?: Promotion[]
  catalog?: Plan[]
  settings?: { signupCredits: number; signupDays: number; submissionPrice: number }
  policy?: Policy
  trials?: Trial[]
  memberships?: Membership[]
  orders: Order[]
  subscriptions: (Owned & { planId: string; expiresAt: number; canceledAt?: number; stripeId?: string; providerBinding?: { provider: "creem"; id: string; orderId: string } })[]
  batches: Batch[]
  ledger: Entry[]
  tasks: Task[]
  posts: (Owned & { title: string; body: string; slug: string; category?: string; updatedAt: number })[]
  tickets: (Owned & {
    subject: string
    hasEarlier?: boolean
    status: "open" | "replied" | "closed"
    messages: { userId: string; body: string; createdAt: number }[]
  })[]
  submissions: (Owned & {
    orderId: string
    title: string
    body: string
    url: string
    cover?: string
    reviewNote?: string
    reviewVersion?: number
    status: "unpaid" | "pending" | "approved" | "rejected" | "correction" | "withdrawn"
  })[]
  ownSubmissions?: DomainState["submissions"]
  partners?: (Owned & { status: "pending" | "approved" | "rejected"; reason: string; reviewerId?: string; reviewedAt?: number; note?: string })[]
  channels?: (Owned & { label: string; status: "active" | "paused" })[]
  sources?: (Owned & { channelId: string })[]
  affiliatePayments?: { id: string; userId: string; operatorId: string; reference?: string; createdAt: number }[]
  allocations?: { id: string; orderId: string; payoutId: string; amount: number }[]
  referrals: (Owned & { code: string; invitedBy?: string })[]
  redeemCampaigns?: { id: string; name: string; policy: string; status: string; createdAt: number }[]
  redeemCampaignClaims?: { campaignId: string; userId: string; code: string }[]
  redeemClaims?: RedemptionClaim[]
  codes: {
    code: string; amount: number; limit: number; expiresAt: number; usedBy: string[]; usedCount?: number
    planId?: string; planName?: string; memberDays?: number; campaignId?: string; creditDays?: number; disabledAt?: number
  }[]
  withdrawals: (Owned & { amount: number; account: string; status: "pending" | "paid" | "rejected" })[]
  timeline: (Owned & { body: string; context?: TimelineContext })[]
  outbox: (Owned & { title: string; body: string; read: boolean })[]
}

export function initial(): DomainState {
  return {
    events: [], orders: [], subscriptions: [], batches: [], ledger: [], tasks: [], posts: [], tickets: [],
    submissions: [], referrals: [], codes: [], withdrawals: [], timeline: [], outbox: [],
  }
}

export function check(value: unknown, message: string, status = 400): asserts value {
  if (!value) throw Object.assign(new Error(message), { status })
}
export function requireItem<T>(item: T | undefined): T {
  check(item, "记录不存在", 404)
  return item
}
export function mine<T extends { userId: string }>(items: T[], userId: string) {
  return items.filter(x => x.userId === userId)
}
export function owned(userId: string, createdAt: number): Owned {
  return { id: crypto.randomUUID(), userId, createdAt }
}
export function log(s: DomainState, userId: string, now: number, context: TimelineContext, body: string, title?: string) {
  s.timeline.unshift({ ...owned(userId, now), body, context })
  if (title) s.outbox.unshift({ ...owned(userId, now), title, body, read: false })
}

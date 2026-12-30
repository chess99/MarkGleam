import type { Owned } from '../../../domain/model.ts'

export type Plan = {
  id: string
  name: string
  price: number
  credits: number
  interval: "once" | "month" | "year"
  enabled: boolean
  cnyPrice?: number
}

export type RefundPeriod = "keep" | "withdraw"
export type RefundReply = {
  reason?: "insufficient_balance" | "access_denied" | "not_found" | "rejected" | "requires_action" | "confirming" | "canceled"
  httpStatus: number
  traceId?: string
}
export type StripeRefundRecord = {
  revision: number
  account: string
  charge: string
  checkedAt: number
  observedRefund?: boolean
  state: "none" | "unknown" | "pending" | "partial" | "failed" | "review" | "succeeded"
  reply?: RefundReply
  refundId?: string
  request?: { key: string; actor: string; at: number; lastAttemptAt?: number; period: RefundPeriod }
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
  checkout?: { processing?: true; stripeLocale?: "zh" | "en" | "ja"; stripeEmail?: string; openedMerchant?: string; paidMerchant?: string; creemProduct?: string; creemSubscription?: string; sourceOrderId?: string; refund?: StripeRefundRecord & { gross: number }; provider: string; key: string; automatic: boolean; startedAt: number; sessionId?: string; url?: string; mode?: "h5" | "pc"; expiresAt?: number }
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

type Entry = Owned & {
  amount: number
  type: "grant" | "reserve" | "consume" | "release" | "expire" | "refund" | "revoke" | "deduct"
  reason: string
  sourceId: string
}
type Membership = Owned & {
  planId: string; name: string
} & (
  | { source: "gift" | "code"; credits: number; startsAt?: number; expiresAt: number }
  | { source: "gift"; credits: 0; startsAt: number; expiresAt?: undefined }
)

export type BillingState = {
  // 写事务只加载当前工作区的账本合计，当次流水在此基础上累加。
  openingBalance?: number
  lifetimeOrder?: Order
  walletTotals?: { balance: number; reserved: number }
  promotions?: Promotion[]
  catalog?: Plan[]
  signupSettings?: { signupCredits: number; signupDays: number }
  trials?: Trial[]
  memberships?: Membership[]
  orders: Order[]
  subscriptions: (Owned & { planId: string; expiresAt: number; canceledAt?: number; stripeId?: string; providerBinding?: { provider: "creem"; id: string; orderId: string } })[]
  batches: Batch[]
  ledger: Entry[]
}

export function initialBilling(): BillingState {
  return { orders: [], subscriptions: [], batches: [], ledger: [] }
}

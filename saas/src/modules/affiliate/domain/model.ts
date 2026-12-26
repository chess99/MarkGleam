import type { Owned } from '../../../domain/model.ts'

export type Policy = {
  mode: "first" | "firstN" | "all"
  firstN: number
  basisPoints: number
  freezeDays: number
  minimum: number
}

export type AffiliateState = {
  paidCount?: number
  affiliateTotals?: { invited: number; earned: number; frozen: number; pending: number; paid: number }
  affiliatePolicy?: Policy
  partners?: (Owned & { status: "pending" | "approved" | "rejected"; reason: string; reviewerId?: string; reviewedAt?: number; note?: string })[]
  channels?: (Owned & { label: string; status: "active" | "paused" })[]
  sources?: (Owned & { channelId: string })[]
  payoutLots?: { id:string; remaining:number }[]
  affiliatePayments?: { id: string; userId: string; operatorId: string; reference?: string; createdAt: number }[]
  allocations?: { id: string; orderId: string; payoutId: string; amount: number }[]
  referrals: (Owned & { code: string; invitedBy?: string })[]
  withdrawals: (Owned & { amount: number; account: string; status: "pending" | "paid" | "rejected" })[]
}

export function initialAffiliate(): AffiliateState {
  return { referrals: [], withdrawals: [] }
}

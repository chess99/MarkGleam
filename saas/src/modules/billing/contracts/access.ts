import type { PublicSite } from '../../../contracts/site-presentation.ts'

// 同源工具站可直接 import type。这里只给出展示和恢复结账所需的字段。
export type AccessSnapshot = {
  user: { id: string; name: string; email: string; avatarId?: string } | null
  operator: boolean
  registration: 'open' | 'invite'
  oauth: string[]
  emailOtp: boolean
  selfServiceDeletion: boolean
  sandbox: boolean
  plan: { id: string; name: string; price: number; cnyPrice?: number; credits: number } | null
  order: {
    id: string; planId: string; amount: number; currency: 'USD' | 'CNY'; cnyPrice?: number
    status: 'pending' | 'paid' | 'canceled' | 'refunded'
    createdAt: number; paidAt?: number; refundedAt?: number
    paymentProvider?: string; paymentMode?: 'pc' | 'h5'; paymentProcessing?: boolean; paymentExpiresAt?: number
  } | null
  membership: {
    planId: string; name: string; source: 'gift' | 'code' | 'trial'
    status: 'active' | 'expired'; expiresAt: number | null
  } | null
  entitlement: 'free' | 'lifetime' | 'member' | 'trial'
  salesPaused: boolean
  checkouts: string[]
  site: PublicSite
}

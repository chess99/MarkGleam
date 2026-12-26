export type RedemptionClaim = {
  code: string; userId: string; claimedAt: number
  rights: { grantId: string; revokedAt?: number; revokedBy?: string; recovered?: number; removedMs?: number }
}

export type RedeemState = {
  redeemCampaigns?: { id: string; name: string; policy: string; status: string; createdAt: number }[]
  redeemCampaignClaims?: { campaignId: string; userId: string; code: string }[]
  redeemClaims?: RedemptionClaim[]
  codes: {
    code: string; amount: number; limit: number; expiresAt: number; usedCount: number
    planId?: string; planName?: string; memberDays?: number; campaignId?: string; creditDays?: number; disabledAt?: number
  }[]
}

export function initialRedeem(): RedeemState {
  return { codes: [] }
}

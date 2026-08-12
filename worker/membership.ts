import type { Env } from './env'

export const prices = {
  annual: { amountCents: 5900, currency: 'CNY' },
  lifetime: { amountCents: 12900, currency: 'CNY' },
} as const

export const getPromotion = (env: Env) => ({
  enabled: env.PROMO_ENABLED !== 'false',
  campaignId: env.PROMO_CAMPAIGN_ID || 'early_access_v1',
  durationDays: (() => {
    const configured = Number(env.PROMO_DURATION_DAYS || 365)
    return Number.isFinite(configured)
      ? Math.min(3650, Math.max(1, Math.round(configured)))
      : 365
  })(),
})

export const addDays = (timestamp: number, days: number) => {
  const date = new Date(timestamp)
  date.setUTCDate(date.getUTCDate() + days)
  return date.getTime()
}

export const readMembership = async (env: Env, userId: string) => {
  const now = Date.now()
  const grant = await env.DB.prepare(
    `SELECT plan, grant_type AS grantType, status, campaign_id AS campaignId,
      source, starts_at AS startsAt, expires_at AS expiresAt
     FROM membership_grant
     WHERE user_id = ?1 AND status = 'active'
       AND starts_at <= ?2 AND (expires_at IS NULL OR expires_at > ?2)
     ORDER BY CASE WHEN expires_at IS NULL THEN 1 ELSE 0 END DESC, expires_at DESC
     LIMIT 1`,
  )
    .bind(userId, now)
    .first<Record<string, string | number | null>>()

  return grant
    ? {
        plan: 'pro' as const,
        grantType: grant.grantType,
        campaignId: grant.campaignId,
        source: grant.source,
        startsAt: Number(grant.startsAt),
        expiresAt: grant.expiresAt === null ? null : Number(grant.expiresAt),
      }
    : {
        plan: 'free' as const,
        grantType: null,
        campaignId: null,
        source: null,
        startsAt: null,
        expiresAt: null,
      }
}

export const claimPromotion = async (
  env: Env,
  userId: string,
  source: string,
) => {
  const promotion = getPromotion(env)
  if (!promotion.enabled) {
    return { ok: false as const, reason: 'promotion_closed' as const }
  }

  const existing = await env.DB.prepare(
    `SELECT id FROM membership_grant WHERE user_id = ?1 AND campaign_id = ?2 LIMIT 1`,
  )
    .bind(userId, promotion.campaignId)
    .first<{ id: string }>()

  if (existing) {
    const membership = await readMembership(env, userId)
    return membership.plan === 'pro'
      ? { ok: true as const, membership }
      : { ok: false as const, reason: 'already_claimed' as const }
  }

  const now = Date.now()
  await env.DB.prepare(
    `INSERT OR IGNORE INTO membership_grant
      (id, user_id, plan, grant_type, status, campaign_id, source,
       starts_at, expires_at, created_at, updated_at)
     VALUES (?1, ?2, 'pro', 'promotion', 'active', ?3, ?4, ?5, ?6, ?5, ?5)`,
  )
    .bind(
      crypto.randomUUID(),
      userId,
      promotion.campaignId,
      source,
      now,
      addDays(now, promotion.durationDays),
    )
    .run()

  return { ok: true as const, membership: await readMembership(env, userId) }
}

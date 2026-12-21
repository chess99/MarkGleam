import type { Env } from './env'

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

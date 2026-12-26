import { sql } from 'drizzle-orm'
import { check } from '../../domain/model.ts'
import { list, type SearchModule } from '../../platform/db/search-types.ts'

const suffix = sql`substr(code, length(code)-5)`

export default {
  lists: {
    'redeem.list': ({ filter }) => list('redeem_codes',
      sql`code,amount,limit_count AS "limit",used_count AS used,expires_at,plan_id,plan_name,member_days,campaign_id,credit_days,disabled_at`,
      ['code', 'plan_id', 'plan_name'], {
        where: filter.campaignId ? sql`campaign_id=${filter.campaignId}` : undefined,
        order: sql`expires_at DESC, code DESC`,
      }),
    'redeem.campaigns': () => list('redeem_campaigns', sql`id,name,status,policy,created_at,
      CAST((SELECT COUNT(*) FROM redeem_codes c WHERE c.campaign_id=redeem_campaigns.id) AS INTEGER) AS code_count,
      CAST((SELECT COALESCE(SUM(used_count), 0) FROM redeem_codes c WHERE c.campaign_id=redeem_campaigns.id) AS INTEGER) AS claim_count`, ['id', 'name']),
    'redeem.codeClaims': ({ repo, filter }) => {
      check(filter.code, '请指定兑换码')
      return list('redeem_claims', sql`user_id,claimed_at,
        CASE WHEN ${repo.json('rights_json','revokedAt')} IS NULL THEN 'active'
        ELSE 'revoked' END AS status`, ['user_id'], {
          where: sql`code=${filter.code.toUpperCase()}`, order: sql`claimed_at DESC, user_id DESC`,
        })
    },
    'redeem.campaignClaims': ({ filter }) => {
      check(filter.campaignId, '请指定兑换活动')
      return list('redeem_claims', sql`user_id,claimed_at,${suffix} AS code_suffix`, ['user_id'], {
        where: sql`code IN (SELECT code FROM redeem_codes WHERE campaign_id=${filter.campaignId})`,
        order: sql`claimed_at DESC, code DESC, user_id DESC`,
        matchExtra: pattern => sql`lower(${suffix}) LIKE ${pattern} ESCAPE '!'`,
      })
    },
  },
} satisfies SearchModule

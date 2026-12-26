// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { sql } from 'drizzle-orm'
import { table, check, integer, primaryKey, text, time, expires, ownership } from '../../platform/db/columns.pg.ts'
import { users, workspaces } from '../../platform/db/core.pg.ts'
import { plans } from '../billing/schema.pg.ts'

const { user, workspace } = ownership(users, workspaces)

export const redeemCampaigns = table('redeem_campaigns', {
  id: text('id').primaryKey().notNull(), name: text('name').notNull(),
  policy: text('policy').notNull(), status: text('status').notNull(),
  createdAt: time('created_at').notNull(),
}, () => [check('redeem_campaign_policy', sql`policy IN ('once','per-code')`),
  check('redeem_campaign_status', sql`status IN ('active','paused')`)])

export const redeemCodes = table('redeem_codes', {
  campaignId: text('campaign_id').references(() => redeemCampaigns.id),
  code: text('code').primaryKey().notNull(), amount: integer('amount').notNull(),
  limitCount: integer('limit_count').notNull(), usedCount: integer('used_count').notNull(), expiresAt: expires(),
  planId: text('plan_id').references(() => plans.id), planName: text('plan_name'), memberDays: integer('member_days'),
  creditDays: integer('credit_days'), disabledAt: time('disabled_at'),
}, () => [check('redeem_counts', sql`limit_count > 0 AND used_count BETWEEN 0 AND limit_count`)])

export const redeemClaims = table('redeem_claims', {
  code: text('code').notNull().references(() => redeemCodes.code), userId: user(), workspaceId: workspace(),
  claimedAt: time('claimed_at').notNull(), rightsJson: text('rights_json').notNull(),
}, t => [primaryKey({ columns: [t.code, t.userId] })])

export const redeemCampaignClaims = table('redeem_campaign_claims', {
  campaignId: text('campaign_id').notNull().references(() => redeemCampaigns.id),
  userId: user(), code: text('code').notNull().references(() => redeemCodes.code),
}, t => [primaryKey({ columns: [t.campaignId, t.userId] })])

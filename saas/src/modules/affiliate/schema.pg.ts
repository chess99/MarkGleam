// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { sql } from 'drizzle-orm'
import { table, check, index, integer, primaryKey, text, uniqueIndex, id, time, created, ownership } from '../../platform/db/columns.pg.ts'
import { users, workspaces } from '../../platform/db/core.pg.ts'
import { orders } from '../billing/schema.pg.ts'

const { user, owned } = ownership(users, workspaces)

export const affiliatePartners = table('affiliate_partners', {
  ...owned(), reason: text('reason').notNull(), status: text('status').notNull(),
  reviewerId: text('reviewer_id').references(() => users.id), reviewedAt: time('reviewed_at'), note: text('note'), createdAt: created(),
}, t => [index('affiliate_partner_attempts').on(t.userId,t.createdAt), check('affiliate_partner_status', sql`status IN ('pending','approved','rejected')`)])

export const affiliateChannels = table('affiliate_channels', {
  ...owned(), label: text('label').notNull(), status: text('status').notNull(), createdAt: created(),
}, t => [index('affiliate_channel_owner').on(t.userId), check('affiliate_channel_status', sql`status IN ('active','paused')`)])

export const affiliateSources = table('affiliate_sources', {
  ...owned(), channelId: text('channel_id').notNull().references(() => affiliateChannels.id), createdAt: created(),
}, t => [uniqueIndex('affiliate_source_user').on(t.userId), index('affiliate_source_channel').on(t.channelId)])

export const referrals = table('referrals', {
  id: id(), userId: user(), code: text('code').notNull(),
  invitedBy: text('invited_by').references(() => users.id), createdAt: created(),
}, t => [uniqueIndex('referrals_user').on(t.userId), uniqueIndex('referrals_code').on(t.code), index('referrals_inviter').on(t.invitedBy)])
export const withdrawals = table('withdrawals', {
  ...owned(), amount: integer('amount').notNull(), account: text('account').notNull(),
  status: text('status', { enum: ['pending', 'paid', 'rejected'] }).notNull(), createdAt: created(),
}, t => [index('withdrawals_workspace_created').on(t.workspaceId, t.createdAt)])

export const affiliatePayments = table('affiliate_payments', {
  id: text('id').primaryKey().notNull().references(() => withdrawals.id), userId: user(),
  operatorId: text('operator_id').notNull().references(() => users.id), reference: text('reference'), createdAt: created(),
}, t => [uniqueIndex('affiliate_payment_reference').on(t.reference)])

export const affiliateAllocations = table('affiliate_allocations', {
  id: id(), payoutId: text('payout_id').notNull().references(() => affiliatePayments.id),
  orderId: text('order_id').notNull().references(() => orders.id), amount: integer('amount').notNull(),
}, t => [uniqueIndex('affiliate_payout_order').on(t.payoutId,t.orderId),
  index('affiliate_alloc_order').on(t.orderId), check('affiliate_line_amount', sql`amount > 0`)])

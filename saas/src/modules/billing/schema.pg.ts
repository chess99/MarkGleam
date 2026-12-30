// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { sql } from 'drizzle-orm'
import { table, check, index, integer, text, uniqueIndex, id, time, flag, created, expires, ownership } from '../../platform/db/columns.pg.ts'
import { users, workspaces } from '../../platform/db/core.pg.ts'

const { owned } = ownership(users, workspaces)

const interval = () => text('interval', { enum: ['once', 'month', 'year'] }).notNull()
export const plans = table('plans', {
  id: id(), name: text('name').notNull(), price: integer('price').notNull(), cnyPrice: integer('cny_price'),
  credits: integer('credits').notNull(), interval: interval(), enabled: flag('enabled'), sortOrder: integer('sort_order').notNull(),
})

const plan = () => text('plan_id').notNull().references(() => plans.id)

export const memberships = table('memberships', {
  ...owned(), planId: plan(), name: text('name').notNull(), credits: integer('credits').notNull(),
  expiresAt: time('expires_at'), startsAt: time('starts_at'), source: text('source', { enum: ['gift', 'code'] }).notNull(), createdAt: created(),
}, t => [
  index('memberships_workspace_created').on(t.workspaceId, t.createdAt),
  uniqueIndex('memberships_lifetime').on(t.workspaceId, t.planId).where(sql`expires_at IS NULL`),
  check('membership_lifetime_gift', sql`expires_at IS NOT NULL OR (source='gift' AND credits=0 AND starts_at IS NOT NULL AND starts_at=created_at)`),
])

// 邀请绑定具体账户，不存储可转发的兑换密钥。激活时使用同一 ID 创建专属积分批次。
export const trialInvitations = table('trial_invitations', {
  ...owned(), planId: plan(), name: text('name').notNull(), credits: integer('credits').notNull(),
  memberDays: integer('member_days').notNull(), inviteUntil: time('invite_until').notNull(),
  issuedBy: text('issued_by').notNull().references(() => users.id),
  status: text('status').notNull(), acceptedAt: time('accepted_at'), expiresAt: time('expires_at'),
  revokedAt: time('revoked_at'), revokedBy: text('revoked_by').references(() => users.id),
  recovered: integer('recovered'), createdAt: created(),
}, t => [index('trial_invites_account').on(t.userId, t.createdAt),
  check('trial_invite_status', sql`status IN ('invited','active','revoked')`)])

// 到期重订会产生新记录，保留工作区的历史订阅。
export const subscriptions = table('subscriptions', {
  ...owned(), planId: plan(), expiresAt: expires(), canceledAt: time('canceled_at'),
  stripeId: text('stripe_id'), providerBindingJson: text('provider_binding_json'), createdAt: created(),
}, t => [
  index('subscriptions_workspace_created').on(t.workspaceId, t.createdAt),
  uniqueIndex('subscriptions_stripe_id').on(t.stripeId),
])

export const orders = table('orders', {
  // 展示申请使用独立商品编号，订单保存成交时的报价。
  ...owned(), planId: text('plan_id').notNull(), planName: text('plan_name'), amount: integer('amount').notNull(),
  currency: text('currency', { enum: ['USD', 'CNY'] }).notNull(), cnyPrice: integer('cny_price'),
  credits: integer('credits').notNull(), interval: interval(),
  status: text('status', { enum: ['pending', 'paid', 'refunded', 'canceled'] }).notNull(),
  reference: text('reference'), checkoutJson: text('checkout_json'), stripeRefundJson: text('stripe_refund_json'), promotionJson:text('promotion_json'),
  subscriptionId: text('subscription_id').references(() => subscriptions.id), invoiceId: text('invoice_id'),
  periodStart: time('period_start'), periodEnd: time('period_end'), commissionJson: text('commission_json'),
  createdAt: created(), paidAt: time('paid_at'), refundedAt: time('refunded_at'),
}, t => [
  uniqueIndex('orders_reference').on(t.reference), uniqueIndex('orders_invoice').on(t.invoiceId),
  index('orders_paid_event').on(t.paidAt), index('orders_refund_event').on(t.refundedAt), index('orders_buyer_paid').on(t.userId,t.paidAt),
  index('orders_workspace_created').on(t.workspaceId, t.createdAt), index('orders_status_created').on(t.status, t.createdAt),
])

export const creditBatches = table('credit_batches', {
  ...owned(), orderId: text('order_id').references(() => orders.id),
  remaining: integer('remaining').notNull(), spent: integer('spent').notNull(),
  expiresAt: time('expires_at'), refunded: flag('refunded'), createdAt: created(),
}, t => [
  index('batches_workspace_expiry').on(t.workspaceId, t.expiresAt, t.createdAt),
  index('batches_order').on(t.orderId), check('batch_balance', sql`remaining >= 0 AND spent >= 0`),
])

export const creditLedger = table('credit_ledger', {
  ...owned(), type: text('type', { enum: ['grant', 'reserve', 'consume', 'release', 'expire', 'refund', 'revoke', 'deduct'] }).notNull(),
  amount: integer('amount').notNull(), reason: text('reason').notNull(), sourceId: text('source_id').notNull(),
  createdAt: created(),
}, t => [index('ledger_workspace_created').on(t.workspaceId, t.createdAt), index('ledger_type_user_created').on(t.type,t.userId,t.createdAt)])
export const promotions = table('promotions', {
  id:text('id').primaryKey().notNull(), planId:text('plan_id').notNull(), basisPoints:integer('basis_points').notNull(),
  startsAt:time('starts_at').notNull(), expiresAt:expires(), status:text('status').notNull(), createdAt:created(),
}, () => [check('promo_rate',sql`basis_points BETWEEN 1 AND 9999`),
  check('promo_window',sql`expires_at>starts_at`),check('promo_status',sql`status IN ('active','paused')`)])

// 账本变更在同一事务内维护此投影。恢复时由账本重新构建。
export const creditBalances = table('credit_balances', {
  workspaceId: text('workspace_id').primaryKey().notNull().references(() => workspaces.id),
  balance: time('balance').notNull(),
})

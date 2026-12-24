import { sql } from 'drizzle-orm'
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const id = () => text('id').primaryKey().notNull()
const time = (name: string) => integer(name)
const flag = (name: string) => integer(name, { mode: 'boolean' }).notNull()
const created = () => time('created_at').notNull()
const updated = () => time('updated_at').notNull()
const expires = () => time('expires_at').notNull()
const interval = () => text('interval', { enum: ['once', 'month', 'year'] }).notNull() // @only billing

export const tenonMeta = sqliteTable('tenon_meta', {
  id: integer('id').primaryKey().notNull(),
  envMode: text('env_mode', { enum: ['sandbox', 'production'] }).notNull(),
  schemaVersion: integer('schema_version').notNull(), updatedAt: updated(),
}, () => [
  check('meta_singleton', sql`id = 1`),
  check('meta_mode', sql`env_mode IN ('sandbox', 'production')`),
])

export const schemaMigrations = sqliteTable('schema_migrations', {
  id: id(), name: text('name').notNull(), appliedAt: time('applied_at').notNull(),
})

export const tenonLimits = sqliteTable('tenon_limits', {
  id: id(), hits: integer('hits').notNull(), untilMs: time('until_ms').notNull(),
}, t => [index('limits_expiry').on(t.untilMs)])

export const appConfig = sqliteTable('app_config', {
  key: text('key').primaryKey().notNull(), valueJson: text('value_json').notNull(), updatedAt: updated(),
})

export const credentials = sqliteTable('credentials', {
  id: id(), iv: text('iv').notNull(), box: text('box').notNull(), updatedAt: updated(),
})

export const users = sqliteTable('users', {
  id: id(), email: text('email').notNull(), name: text('name').notNull(),
  avatarId:text('avatar_id'),avatarSize:integer('avatar_size'),avatarDigest:text('avatar_digest'),
  role: text('role', { enum: ['admin', 'user'] }).notNull(), verified: flag('verified'),
  disabledAt: time('disabled_at'), createdAt: created(),
}, t => [uniqueIndex('users_email').on(t.email), index('users_created').on(t.createdAt, t.id),
  check('user_role', sql`role IN ('admin', 'user')`)])

// A consented conversion is at most one immutable snapshot per account; no click/session log.
export const signupOrigins = sqliteTable('signup_origins', {
  id:id().references(()=>users.id), source:text('source').notNull(), medium:text('medium').notNull(),
  campaign:text('campaign').notNull(), term:text('term').notNull(),
  content:text('content').notNull(), referrer:text('referrer').notNull(), country:text('country').notNull(), createdAt:created(),
},t=>[index('signup_origin_created').on(t.createdAt)])

const user = () => text('user_id').notNull().references(() => users.id)

export const workspaces = sqliteTable('workspaces', {
  id: id(), name: text('name').notNull(), kind: text('kind', { enum: ['personal', 'team'] }).notNull(),
  ownerUserId: text('owner_user_id').notNull().references(() => users.id), createdAt: created(),
  version: integer('version').notNull().default(0),
}, t => [index('workspaces_owner').on(t.ownerUserId), check('workspace_kind', sql`kind IN ('personal', 'team')`)])

const workspace = () => text('workspace_id').notNull().references(() => workspaces.id)
const owned = () => ({ id: id(), workspaceId: workspace(), userId: user() })

export const workspaceMembers = sqliteTable('workspace_members', {
  workspaceId: workspace(), userId: user(), role: text('role').notNull(),
}, t => [primaryKey({ columns: [t.workspaceId, t.userId] }), index('members_user').on(t.userId)])

export const verificationCodes = sqliteTable('verification_codes', {
  digest: text('digest').primaryKey().notNull(), userId: user(),
  purpose: text('purpose', { enum: ['reset', 'verify'] }).notNull(), expiresAt: expires(), createdAt: created(),
}, t => [
  check('verification_purpose', sql`purpose IN ('reset', 'verify')`),
  index('verification_user').on(t.userId, t.purpose), index('verification_expiry').on(t.expiresAt),
])

export const roles = sqliteTable('roles', {
  id: id(), name: text('name').notNull(), scopesJson: text('scopes_json').notNull(),
  revision: integer('revision').notNull(), createdAt: created(), updatedAt: time('updated_at'),
}, t => [uniqueIndex('roles_name').on(t.name)])

export const userRoles = sqliteTable('user_roles', {
  userId: user(), roleId: text('role_id').notNull().references(() => roles.id),
}, t => [primaryKey({ columns: [t.userId, t.roleId] }), index('user_roles_role').on(t.roleId)])

// @module agents
export const serviceAccounts = sqliteTable('service_accounts', {
  id:id(), sponsorId:text('sponsor_id').notNull().references(() => users.id),
  name:text('name').notNull(), createdAt:created(),
})

export const agentTokens = sqliteTable('agent_tokens', {
  ...owned(), serviceAccountId:text('service_account_id').references(() => serviceAccounts.id),
  keyPrefix:text('key_prefix'), lastUsedAt:time('last_used_at'), name: text('name').notNull(), digest: text('digest').notNull(), credentialVersion: integer('credential_version'),
  scopesJson: text('scopes_json').notNull(), expiresAt: expires(), createdAt: created(), revokedAt: time('revoked_at'),
}, t => [uniqueIndex('agent_digest').on(t.digest), index('agent_owner').on(t.workspaceId, t.userId)])

export const approvals = sqliteTable('approvals', {
  id: id(), agentId: text('agent_id').notNull().references(() => agentTokens.id), workspaceId: workspace(),
  userId: text('user_id').references(() => users.id),
  operation: text('operation').notNull(), inputJson: text('input_json').notNull(), quoteJson: text('quote_json'),
  status: text('status', { enum: ['pending', 'approved', 'rejected'] }).notNull(),
  createdAt: created(), decidedAt: time('decided_at'),
}, t => [index('approvals_queue').on(t.workspaceId, t.status, t.createdAt)])
// @end

export const idempotencyReceipts = sqliteTable('idempotency_receipts', {
  key: text('key').primaryKey().notNull(), hash: text('hash').notNull(),
  resultJson: text('result_json').notNull(), expiresAt: expires(),
}, t => [index('receipts_expiry').on(t.expiresAt)])

// 系统事件可能没有工作区，审计主体标识需在令牌移除后保留。
export const auditLogs = sqliteTable('audit_logs', {
  id: id(), userId: text('user_id').notNull(), workspaceId: text('workspace_id'),
  operation: text('operation').notNull(), agentId: text('agent_id'), status:text('status'), targetId:text('target_id'), durationMs:integer('duration_ms'), roleChangeJson: text('role_change_json'),
  createdAt: created(),
}, t => [index('audit_created').on(t.createdAt), index('audit_user_created').on(t.userId, t.createdAt)])

export const outboxDeliveries = sqliteTable('outbox_deliveries', {
  id: id(), channel: text('channel').notNull(), operation: text('operation').notNull(),
  payloadJson: text('payload_json').notNull(), status: text('status', { enum: ['pending', 'failed', 'sent'] }).notNull(),
  attempts: integer('attempts').notNull(), nextAt: time('next_at').notNull(),
  lastError: text('last_error'), lease: text('lease'), createdAt: created(),
}, t => [index('outbox_queue').on(t.status, t.nextAt)])

// @module billing
export const plans = sqliteTable('plans', {
  id: id(), name: text('name').notNull(), price: integer('price').notNull(), cnyPrice: integer('cny_price'),
  credits: integer('credits').notNull(), interval: interval(), enabled: flag('enabled'), sortOrder: integer('sort_order').notNull(),
})

const plan = () => text('plan_id').notNull().references(() => plans.id)

export const memberships = sqliteTable('memberships', {
  ...owned(), planId: plan(), name: text('name').notNull(), credits: integer('credits').notNull(),
  expiresAt: expires(), startsAt: time('starts_at'), source: text('source', { enum: ['gift', 'code'] }).notNull(), createdAt: created(),
}, t => [index('memberships_workspace_created').on(t.workspaceId, t.createdAt)])

// 邀请绑定具体账户，不存储可转发的兑换密钥。激活时使用同一 ID 创建专属积分批次。
export const trialInvitations = sqliteTable('trial_invitations', {
  ...owned(), planId: plan(), name: text('name').notNull(), credits: integer('credits').notNull(),
  memberDays: integer('member_days').notNull(), inviteUntil: time('invite_until').notNull(),
  issuedBy: text('issued_by').notNull().references(() => users.id),
  status: text('status').notNull(), acceptedAt: time('accepted_at'), expiresAt: time('expires_at'),
  revokedAt: time('revoked_at'), revokedBy: text('revoked_by').references(() => users.id),
  recovered: integer('recovered'), createdAt: created(),
}, t => [index('trial_invites_account').on(t.userId, t.createdAt),
  check('trial_invite_status', sql`status IN ('invited','active','revoked')`)])

// 到期重订会产生新记录，保留工作区的历史订阅。
export const subscriptions = sqliteTable('subscriptions', {
  ...owned(), planId: plan(), expiresAt: expires(), canceledAt: time('canceled_at'),
  stripeId: text('stripe_id'), providerBindingJson: text('provider_binding_json'), createdAt: created(),
}, t => [
  index('subscriptions_workspace_created').on(t.workspaceId, t.createdAt),
  uniqueIndex('subscriptions_stripe_id').on(t.stripeId),
])

export const orders = sqliteTable('orders', {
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

export const creditBatches = sqliteTable('credit_batches', {
  ...owned(), orderId: text('order_id').references(() => orders.id),
  remaining: integer('remaining').notNull(), spent: integer('spent').notNull(),
  expiresAt: time('expires_at'), refunded: flag('refunded'), createdAt: created(),
}, t => [
  index('batches_workspace_expiry').on(t.workspaceId, t.expiresAt, t.createdAt),
  index('batches_order').on(t.orderId), check('batch_balance', sql`remaining >= 0 AND spent >= 0`),
])

export const creditLedger = sqliteTable('credit_ledger', {
  ...owned(), type: text('type', { enum: ['grant', 'reserve', 'consume', 'release', 'expire', 'refund', 'revoke', 'deduct'] }).notNull(),
  amount: integer('amount').notNull(), reason: text('reason').notNull(), sourceId: text('source_id').notNull(),
  createdAt: created(),
}, t => [index('ledger_workspace_created').on(t.workspaceId, t.createdAt), index('ledger_type_user_created').on(t.type,t.userId,t.createdAt)])
// @end

// @module ai
export const tasks = sqliteTable('tasks', {
  ...owned(), kind: text('kind', { enum: ['image', 'text', 'music', 'video'] }).notNull(),
  style: text('style').notNull(), prompt: text('prompt').notNull(), cost: integer('cost').notNull(),
  status: text('status', { enum: ['pending', 'succeeded', 'failed'] }).notNull(),
  chatModel: text('chat_model'), chatDraft: text('chat_draft'), output: text('output'), error: text('error'), conversationId: text('conversation_id'),
  provider: text('provider'), predictionId: text('prediction_id'), createdAt: created(),
  dispatchedAt: time('dispatched_at'), pollingAt: time('polling_at'), progress: text('progress'), nextPollAt: time('next_poll_at'), finishedAt: time('finished_at'),
}, t => [index('tasks_workspace_created').on(t.workspaceId, t.createdAt), index('tasks_status_created').on(t.status, t.createdAt),
  index('tasks_conversation').on(t.workspaceId, t.userId, t.conversationId, t.createdAt, t.id)])

export const taskHolds = sqliteTable('task_holds', {
  taskId: text('task_id').notNull().references(() => tasks.id),
  batchId: text('batch_id').notNull().references(() => creditBatches.id), amount: integer('amount').notNull(),
}, t => [primaryKey({ columns: [t.taskId, t.batchId] }), check('hold_amount', sql`amount > 0`)])
// @end

// @module content
export const posts = sqliteTable('posts', {
  id: id(), userId: user(), slug: text('slug').notNull(), title: text('title').notNull(),
  body: text('body').notNull(), category: text('category'), createdAt: created(), updatedAt: updated(),
}, t => [uniqueIndex('posts_slug').on(t.slug)])
export const postCategories = sqliteTable('post_categories', {
  id:id(),name:text('name').notNull(),key:text('key').notNull(),createdAt:created(),retiredAt:time('retired_at'),
},t=>[uniqueIndex('post_categories_key').on(t.key)])
export const postWorks = sqliteTable('post_works', {
  id: id(), userId: user(), slug: text('slug').notNull(), head: integer('head').notNull(),
  published: integer('published'), version: integer('version').notNull(), archivedAt: time('archived_at'),
  createdAt: created(), updatedAt: updated(),
}, t => [uniqueIndex('post_work_slug').on(t.slug), index('post_work_owner').on(t.userId, t.updatedAt)])
export const postRevisions = sqliteTable('post_revisions', {
  id: id(), postId: text('post_id').notNull().references(() => postWorks.id), seq: integer('seq').notNull(),
  userId: user(), title: text('title').notNull(), body: text('body').notNull(), category: text('category'),
  cover: text('cover'), imagesJson: text('images_json').notNull(), createdAt: created(),
}, t => [uniqueIndex('post_revision_number').on(t.postId,t.seq)])
export const postImages = sqliteTable('post_images', {
  id: id(), postId: text('post_id').notNull().references(() => postWorks.id), userId: user(),
  size: integer('size').notNull(), digest: text('digest').notNull(), createdAt: created(),
}, t => [index('post_image_library').on(t.postId,t.createdAt)])
// @end

// @module support
export const tickets = sqliteTable('tickets', {
  ...owned(), subject: text('subject').notNull(), status: text('status', { enum: ['open', 'replied', 'closed'] }).notNull(),
  createdAt: created(),
}, t => [index('tickets_workspace_created').on(t.workspaceId, t.createdAt)])

export const ticketFiles = sqliteTable('ticket_files', {
  id: id(), ticketId: text('ticket_id').notNull().references(() => tickets.id), userId: user(),
  size: integer('size').notNull(), digest: text('digest').notNull(), createdAt: created(),
}, t => [index('ticket_file_library').on(t.ticketId,t.createdAt)])

export const ticketMessages = sqliteTable('ticket_messages', {
  id: id(), ticketId: text('ticket_id').notNull().references(() => tickets.id), userId: user(),
  body: text('body').notNull(), createdAt: created(),
}, t => [index('messages_ticket_created').on(t.ticketId, t.createdAt)])
// @end

// @module showcase
export const submissions = sqliteTable('submissions', {
  ...owned(), orderId: text('order_id').notNull().references(() => orders.id), title: text('title').notNull(),
  body: text('body').notNull(), url: text('url').notNull(),
  cover: text('cover'), reviewNote: text('review_note'), reviewVersion: integer('review_version'),
  status: text('status', { enum: ['unpaid', 'pending', 'approved', 'rejected', 'correction', 'withdrawn'] }).notNull(), createdAt: created(),
}, t => [uniqueIndex('submissions_order').on(t.orderId), index('submissions_workspace_created').on(t.workspaceId, t.createdAt)])
// @end

// @module affiliate
export const affiliatePartners = sqliteTable('affiliate_partners', {
  ...owned(), reason: text('reason').notNull(), status: text('status').notNull(),
  reviewerId: text('reviewer_id').references(() => users.id), reviewedAt: time('reviewed_at'), note: text('note'), createdAt: created(),
}, t => [index('affiliate_partner_attempts').on(t.userId,t.createdAt), check('affiliate_partner_status', sql`status IN ('pending','approved','rejected')`)])

export const affiliateChannels = sqliteTable('affiliate_channels', {
  ...owned(), label: text('label').notNull(), status: text('status').notNull(), createdAt: created(),
}, t => [index('affiliate_channel_owner').on(t.userId), check('affiliate_channel_status', sql`status IN ('active','paused')`)])

export const affiliateSources = sqliteTable('affiliate_sources', {
  ...owned(), channelId: text('channel_id').notNull().references(() => affiliateChannels.id), createdAt: created(),
}, t => [uniqueIndex('affiliate_source_user').on(t.userId), index('affiliate_source_channel').on(t.channelId)])

export const referrals = sqliteTable('referrals', {
  id: id(), userId: user(), code: text('code').notNull(),
  invitedBy: text('invited_by').references(() => users.id), createdAt: created(),
}, t => [uniqueIndex('referrals_user').on(t.userId), uniqueIndex('referrals_code').on(t.code), index('referrals_inviter').on(t.invitedBy)])
// @end

// @module billing
export const promotions = sqliteTable('promotions', {
  id:text('id').primaryKey().notNull(), planId:text('plan_id').notNull(), basisPoints:integer('basis_points').notNull(),
  startsAt:time('starts_at').notNull(), expiresAt:expires(), status:text('status').notNull(), createdAt:created(),
}, () => [check('promo_rate',sql`basis_points BETWEEN 1 AND 9999`),
  check('promo_window',sql`expires_at>starts_at`),check('promo_status',sql`status IN ('active','paused')`)])

export const redeemCampaigns = sqliteTable('redeem_campaigns', {
  id: text('id').primaryKey().notNull(), name: text('name').notNull(),
  policy: text('policy').notNull(), status: text('status').notNull(),
  createdAt: time('created_at').notNull(),
}, () => [check('redeem_campaign_policy', sql`policy IN ('once','per-code')`),
  check('redeem_campaign_status', sql`status IN ('active','paused')`)])

export const redeemCodes = sqliteTable('redeem_codes', {
  campaignId: text('campaign_id').references(() => redeemCampaigns.id),
  code: text('code').primaryKey().notNull(), amount: integer('amount').notNull(),
  limitCount: integer('limit_count').notNull(), usedCount: integer('used_count').notNull(), expiresAt: expires(),
  planId: text('plan_id').references(() => plans.id), planName: text('plan_name'), memberDays: integer('member_days'),
  creditDays: integer('credit_days'), disabledAt: time('disabled_at'),
}, () => [check('redeem_counts', sql`limit_count > 0 AND used_count BETWEEN 0 AND limit_count`)])

export const redeemClaims = sqliteTable('redeem_claims', {
  code: text('code').notNull().references(() => redeemCodes.code), userId: user(), workspaceId: workspace(),
  claimedAt: time('claimed_at').notNull(), rightsJson: text('rights_json'),
}, t => [primaryKey({ columns: [t.code, t.userId] })])

export const redeemCampaignClaims = sqliteTable('redeem_campaign_claims', {
  campaignId: text('campaign_id').notNull().references(() => redeemCampaigns.id),
  userId: user(), code: text('code').notNull().references(() => redeemCodes.code),
}, t => [primaryKey({ columns: [t.campaignId, t.userId] })])
// @end

// @module affiliate
export const withdrawals = sqliteTable('withdrawals', {
  ...owned(), amount: integer('amount').notNull(), account: text('account').notNull(),
  status: text('status', { enum: ['pending', 'paid', 'rejected'] }).notNull(), createdAt: created(),
}, t => [index('withdrawals_workspace_created').on(t.workspaceId, t.createdAt)])

export const affiliatePayments = sqliteTable('affiliate_payments', {
  id: text('id').primaryKey().notNull().references(() => withdrawals.id), userId: user(),
  operatorId: text('operator_id').notNull().references(() => users.id), reference: text('reference'), createdAt: created(),
}, t => [uniqueIndex('affiliate_payment_reference').on(t.reference)])

export const affiliateAllocations = sqliteTable('affiliate_allocations', {
  id: id(), payoutId: text('payout_id').notNull().references(() => affiliatePayments.id),
  orderId: text('order_id').notNull().references(() => orders.id), amount: integer('amount').notNull(),
}, t => [uniqueIndex('affiliate_payout_order').on(t.payoutId,t.orderId),
  index('affiliate_alloc_order').on(t.orderId), check('affiliate_line_amount', sql`amount > 0`)])
// @end

export const timelineEvents = sqliteTable('timeline_events', {
  ...owned(), body: text('body').notNull(), contextJson: text('context_json'), createdAt: created(),
}, t => [index('timeline_user_created').on(t.userId, t.createdAt)])

export const inboxMessages = sqliteTable('inbox_messages', {
  ...owned(), title: text('title').notNull(), body: text('body').notNull(), read: flag('read'), createdAt: created(),
}, t => [index('inbox_user_created').on(t.userId, t.createdAt)])

export { user as identityUsers, session as identitySessions, account as identityAccounts, verification as identityVerifications } from '../identity/sqlite.ts'

export const identityInvitations = sqliteTable('identity_invitations', {
  id: id(), digest: text('digest').notNull(), createdBy: text('created_by').notNull().references(() => users.id),
  createdAt: created(), expiresAt: expires(), usedAt: time('used_at'), revokedAt: time('revoked_at'), disabledAt: time('disabled_at'),
  maxUses: integer('max_uses').notNull(), usedCount: integer('used_count').notNull().default(0),
}, t => [check('identity_invitation_max_uses', sql`max_uses BETWEEN 1 AND 100`),
  check('identity_invitation_usage', sql`used_count BETWEEN 0 AND max_uses`),
  uniqueIndex('identity_invitation_digest').on(t.digest), index('identity_invitation_created').on(t.createdAt)])
export const identityChallenges = sqliteTable('identity_challenges', {
  id: id(), nonceHash: text('nonce_hash').notNull(), expiresAt: expires(),
}, t => [index('identity_challenge_expiry').on(t.expiresAt)])

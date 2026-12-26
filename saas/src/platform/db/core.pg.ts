// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { sql } from 'drizzle-orm'
import { table, check, index, integer, primaryKey, text, uniqueIndex, id, time, flag, created, updated, expires } from './columns.pg.ts'

export const tenonMeta = table('tenon_meta', {
  id: integer('id').primaryKey().notNull(),
  envMode: text('env_mode', { enum: ['sandbox', 'production'] }).notNull(),
  schemaVersion: integer('schema_version').notNull(), updatedAt: updated(),
  workspaceRevision: time('workspace_revision').notNull().default(0),
}, () => [
  check('meta_singleton', sql`id = 1`),
  check('meta_mode', sql`env_mode IN ('sandbox', 'production')`),
])

export const schemaMigrations = table('schema_migrations', {
  id: id(), name: text('name').notNull(), appliedAt: time('applied_at').notNull(),
})

export const tenonLimits = table('tenon_limits', {
  id: id(), hits: integer('hits').notNull(), untilMs: time('until_ms').notNull(),
}, t => [index('limits_expiry').on(t.untilMs)])

export const appConfig = table('app_config', {
  key: text('key').primaryKey().notNull(), valueJson: text('value_json').notNull(), updatedAt: updated(),
})

export const credentials = table('credentials', {
  id: id(), iv: text('iv').notNull(), box: text('box').notNull(), updatedAt: updated(),
})

export const users = table('users', {
  id: id(), email: text('email').notNull(), name: text('name').notNull(),
  avatarId:text('avatar_id'),avatarSize:integer('avatar_size'),avatarDigest:text('avatar_digest'),
  role: text('role', { enum: ['admin', 'user'] }).notNull().default('user'), verified: flag('verified'),
  image: text('image'), updatedAt: updated().default(0), verifiedAt: time('verified_at'),
  provisionedAt: time('provisioned_at'), disabledAt: time('disabled_at'), createdAt: created(),
}, t => [uniqueIndex('users_email').on(t.email), index('users_created').on(t.createdAt, t.id),
  check('user_role', sql`role IN ('admin', 'user')`)])

// A consented conversion is at most one immutable snapshot per account; no click/session log.
export const signupOrigins = table('signup_origins', {
  id:id().references(()=>users.id), source:text('source').notNull(), medium:text('medium').notNull(),
  campaign:text('campaign').notNull(), term:text('term').notNull(),
  content:text('content').notNull(), referrer:text('referrer').notNull(), country:text('country').notNull(), createdAt:created(),
},t=>[index('signup_origin_created').on(t.createdAt)])

const user = () => text('user_id').notNull().references(() => users.id)

export const workspaces = table('workspaces', {
  id: id(), name: text('name').notNull(), kind: text('kind', { enum: ['personal', 'team'] }).notNull(),
  ownerUserId: text('owner_user_id').notNull().references(() => users.id), createdAt: created(),
  version: integer('version').notNull().default(0),
}, t => [index('workspaces_owner').on(t.ownerUserId),
  uniqueIndex('workspaces_one_personal').on(t.ownerUserId).where(sql`kind = 'personal'`),
  check('workspace_kind', sql`kind IN ('personal', 'team')`)])

const workspace = () => text('workspace_id').notNull().references(() => workspaces.id)
const owned = () => ({ id: id(), workspaceId: workspace(), userId: user() })

export const workspaceMembers = table('workspace_members', {
  workspaceId: workspace(), userId: user(), role: text('role').notNull(),
}, t => [primaryKey({ columns: [t.workspaceId, t.userId] }), index('members_user').on(t.userId)])

export const verificationCodes = table('verification_codes', {
  digest: text('digest').primaryKey().notNull(), userId: user(),
  purpose: text('purpose', { enum: ['reset', 'verify'] }).notNull(), expiresAt: expires(), createdAt: created(),
}, t => [
  check('verification_purpose', sql`purpose IN ('reset', 'verify')`),
  index('verification_user').on(t.userId, t.purpose), index('verification_expiry').on(t.expiresAt),
])

export const roles = table('roles', {
  id: id(), name: text('name').notNull(), scopesJson: text('scopes_json').notNull(),
  revision: integer('revision').notNull(), createdAt: created(), updatedAt: time('updated_at'),
}, t => [uniqueIndex('roles_name').on(t.name)])

export const userRoles = table('user_roles', {
  userId: user(), roleId: text('role_id').notNull().references(() => roles.id),
}, t => [primaryKey({ columns: [t.userId, t.roleId] }), index('user_roles_role').on(t.roleId)])

export const idempotencyReceipts = table('idempotency_receipts', {
  key: text('key').primaryKey().notNull(), hash: text('hash').notNull(),
  resultJson: text('result_json').notNull(), expiresAt: expires(),
}, t => [index('receipts_expiry').on(t.expiresAt)])

// 系统事件可能没有工作区，审计主体标识需在令牌移除后保留。
export const auditLogs = table('audit_logs', {
  id: id(), userId: text('user_id').notNull(), workspaceId: text('workspace_id'),
  operation: text('operation').notNull(), agentId: text('agent_id'), status:text('status'), targetId:text('target_id'), durationMs:integer('duration_ms'), roleChangeJson: text('role_change_json'),
  createdAt: created(),
}, t => [index('audit_created').on(t.createdAt), index('audit_user_created').on(t.userId, t.createdAt)])

export const outboxDeliveries = table('outbox_deliveries', {
  id: id(), channel: text('channel').notNull(), operation: text('operation').notNull(),
  payloadJson: text('payload_json').notNull(), status: text('status', { enum: ['pending', 'failed', 'sent'] }).notNull(),
  attempts: integer('attempts').notNull(), nextAt: time('next_at').notNull(),
  lastError: text('last_error'), lease: text('lease'), createdAt: created(),
}, t => [index('outbox_queue').on(t.status, t.nextAt)])

export const timelineEvents = table('timeline_events', {
  ...owned(), body: text('body').notNull(), contextJson: text('context_json'), createdAt: created(),
}, t => [index('timeline_user_created').on(t.userId, t.createdAt)])

export const inboxMessages = table('inbox_messages', {
  ...owned(), title: text('title').notNull(), body: text('body').notNull(), read: flag('read'), createdAt: created(),
}, t => [index('inbox_user_created').on(t.userId, t.createdAt)])

export { session as identitySessions, account as identityAccounts, verification as identityVerifications } from '../identity/pg.ts'

export const identityInvitations = table('identity_invitations', {
  id: id(), digest: text('digest').notNull(), createdBy: text('created_by').notNull().references(() => users.id),
  createdAt: created(), expiresAt: expires(), usedAt: time('used_at'), revokedAt: time('revoked_at'), disabledAt: time('disabled_at'),
  maxUses: integer('max_uses').notNull(), usedCount: integer('used_count').notNull().default(0),
}, t => [check('identity_invitation_max_uses', sql`max_uses BETWEEN 1 AND 100`),
  check('identity_invitation_usage', sql`used_count BETWEEN 0 AND max_uses`),
  uniqueIndex('identity_invitation_digest').on(t.digest), index('identity_invitation_created').on(t.createdAt)])
export const identityChallenges = table('identity_challenges', {
  id: id(), nonceHash: text('nonce_hash').notNull(), expiresAt: expires(),
}, t => [index('identity_challenge_expiry').on(t.expiresAt)])

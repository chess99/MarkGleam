// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { table, index, integer, text, uniqueIndex, id, time, created, expires, ownership } from '../../platform/db/columns.pg.ts'
import { users, workspaces } from '../../platform/db/core.pg.ts'

const { workspace, owned } = ownership(users, workspaces)

export const serviceAccounts = table('service_accounts', {
  id:id(), sponsorId:text('sponsor_id').notNull().references(() => users.id),
  name:text('name').notNull(), createdAt:created(),
})

export const agentTokens = table('agent_tokens', {
  ...owned(), serviceAccountId:text('service_account_id').references(() => serviceAccounts.id),
  keyPrefix:text('key_prefix'), lastUsedAt:time('last_used_at'), name: text('name').notNull(), digest: text('digest').notNull(), credentialVersion: integer('credential_version'),
  scopesJson: text('scopes_json').notNull(), expiresAt: expires(), createdAt: created(), revokedAt: time('revoked_at'),
}, t => [uniqueIndex('agent_digest').on(t.digest), index('agent_owner').on(t.workspaceId, t.userId)])

export const approvals = table('approvals', {
  id: id(), agentId: text('agent_id').notNull().references(() => agentTokens.id), workspaceId: workspace(),
  userId: text('user_id').references(() => users.id),
  operation: text('operation').notNull(), inputJson: text('input_json').notNull(), quoteJson: text('quote_json'),
  status: text('status', { enum: ['pending', 'approved', 'rejected'] }).notNull(),
  createdAt: created(), decidedAt: time('decided_at'),
}, t => [index('approvals_queue').on(t.workspaceId, t.status, t.createdAt)])

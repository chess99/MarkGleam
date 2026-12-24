import { sqliteTable, text, index, uniqueIndex, integer } from 'drizzle-orm/sqlite-core'

const id = () => text('id').notNull().primaryKey()
const when = (name: string) => integer(name, { mode: 'timestamp_ms' })
const flag = (name: string) => integer(name, { mode: 'boolean' })

export const user = sqliteTable('identity_users', {
  id: id(), name: text('name').notNull(), email: text('email').notNull(),
  emailVerified: flag('email_verified').notNull(), image: text('image'),
  createdAt: when('created_at').notNull(), updatedAt: when('updated_at').notNull(),
}, t => [uniqueIndex('identity_users_email').on(t.email)])

export const session = sqliteTable('identity_sessions', {
  id: id(), userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  token: text('token').notNull(), expiresAt: when('expires_at').notNull(),
  createdAt: when('created_at').notNull(), updatedAt: when('updated_at').notNull(),
  ipAddress: text('ip_address'), userAgent: text('user_agent'),
}, t => [uniqueIndex('identity_sessions_token').on(t.token), index('identity_sessions_user').on(t.userId)])

export const account = sqliteTable('identity_accounts', {
  id: id(), userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  providerId: text('provider_id').notNull(), accountId: text('account_id').notNull(),
  accessToken: text('access_token'), refreshToken: text('refresh_token'), idToken: text('id_token'),
  accessTokenExpiresAt: when('access_token_expires_at'), refreshTokenExpiresAt: when('refresh_token_expires_at'),
  scope: text('scope'), password: text('password'),
  createdAt: when('created_at').notNull(), updatedAt: when('updated_at').notNull(),
}, t => [uniqueIndex('identity_accounts_provider').on(t.providerId, t.accountId), index('identity_accounts_user').on(t.userId)])

export const verification = sqliteTable('identity_verifications', {
  id: id(), identifier: text('identifier').notNull(), value: text('value').notNull(),
  expiresAt: when('expires_at').notNull(), createdAt: when('created_at').notNull(), updatedAt: when('updated_at').notNull(),
}, t => [index('identity_verifications_key').on(t.identifier), index('identity_verifications_expiry').on(t.expiresAt)])

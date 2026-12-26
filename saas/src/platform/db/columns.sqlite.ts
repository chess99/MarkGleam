import { integer, text, type AnySQLiteColumn as Column } from 'drizzle-orm/sqlite-core'
export { check, index, integer, primaryKey, sqliteTable as table, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
export const time = (name: string) => integer(name)
export const boolean = (name: string) => integer(name, { mode: 'boolean' })
export const when = (name: string) => integer(name, { mode: 'timestamp_ms' })
export const accountTime = when

export const id = () => text('id').primaryKey().notNull()
export const flag = (name: string) => boolean(name).notNull()
export const created = () => time('created_at').notNull()
export const updated = () => time('updated_at').notNull()
export const expires = () => time('expires_at').notNull()

export function ownership(users: { id: Column }, workspaces: { id: Column }) {
  const user = () => text('user_id').notNull().references(() => users.id)
  const workspace = () => text('workspace_id').notNull().references(() => workspaces.id)
  return { user, workspace, owned: () => ({ id: id(), workspaceId: workspace(), userId: user() }) }
}

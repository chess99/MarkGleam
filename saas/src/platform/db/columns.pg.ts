import { bigint, boolean, text, type AnyPgColumn as Column, timestamp, customType } from 'drizzle-orm/pg-core'
export { check, index, integer, primaryKey, pgTable as table, text, uniqueIndex, boolean } from 'drizzle-orm/pg-core'
export const time = (name: string) => bigint(name, { mode: 'number' })
export const when = (name: string) => timestamp(name, { mode: 'date', withTimezone: true })
// Better Auth 需要 Date。users 的业务时间在两个驱动上均以毫秒存储。
export const accountTime = customType<{ data: Date, driverData: number | string }>({
  dataType: () => 'bigint',
  fromDriver: value => new Date(Number(value)),
  toDriver: value => value.getTime(),
})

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

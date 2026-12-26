// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { table, index, integer, text, uniqueIndex, created, ownership } from '../../platform/db/columns.pg.ts'
import { users, workspaces } from '../../platform/db/core.pg.ts'
import { orders } from '../billing/schema.pg.ts'

const { owned } = ownership(users, workspaces)

export const submissions = table('submissions', {
  ...owned(), orderId: text('order_id').notNull().references(() => orders.id), title: text('title').notNull(),
  body: text('body').notNull(), url: text('url').notNull(),
  cover: text('cover'), reviewNote: text('review_note'), reviewVersion: integer('review_version').notNull().default(0),
  status: text('status', { enum: ['unpaid', 'pending', 'approved', 'rejected', 'correction', 'withdrawn'] }).notNull(), createdAt: created(),
}, t => [uniqueIndex('submissions_order').on(t.orderId), index('submissions_workspace_created').on(t.workspaceId, t.createdAt)])

import { table, index, integer, text, uniqueIndex, created, ownership } from '../../platform/db/columns.sqlite.ts'
import { users, workspaces } from '../../platform/db/core.sqlite.ts'
import { orders } from '../billing/schema.sqlite.ts'

const { owned } = ownership(users, workspaces)

export const submissions = table('submissions', {
  ...owned(), orderId: text('order_id').notNull().references(() => orders.id), title: text('title').notNull(),
  body: text('body').notNull(), url: text('url').notNull(),
  cover: text('cover'), reviewNote: text('review_note'), reviewVersion: integer('review_version').notNull().default(0),
  status: text('status', { enum: ['unpaid', 'pending', 'approved', 'rejected', 'correction', 'withdrawn'] }).notNull(), createdAt: created(),
}, t => [uniqueIndex('submissions_order').on(t.orderId), index('submissions_workspace_created').on(t.workspaceId, t.createdAt)])

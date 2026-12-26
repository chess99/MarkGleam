// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { table, index, integer, text, id, created, ownership } from '../../platform/db/columns.pg.ts'
import { users, workspaces } from '../../platform/db/core.pg.ts'

const { user, owned } = ownership(users, workspaces)

export const tickets = table('tickets', {
  ...owned(), subject: text('subject').notNull(), status: text('status', { enum: ['open', 'replied', 'closed'] }).notNull(),
  createdAt: created(),
}, t => [index('tickets_workspace_created').on(t.workspaceId, t.createdAt)])

export const ticketFiles = table('ticket_files', {
  id: id(), ticketId: text('ticket_id').notNull().references(() => tickets.id), userId: user(),
  size: integer('size').notNull(), digest: text('digest').notNull(), createdAt: created(),
}, t => [index('ticket_file_library').on(t.ticketId,t.createdAt)])

export const ticketMessages = table('ticket_messages', {
  id: id(), ticketId: text('ticket_id').notNull().references(() => tickets.id), userId: user(),
  body: text('body').notNull(), createdAt: created(),
}, t => [index('messages_ticket_created').on(t.ticketId, t.createdAt)])

// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { sql } from 'drizzle-orm'
import { table, check, index, integer, primaryKey, text, time, created, ownership } from '../../platform/db/columns.pg.ts'
import { users, workspaces } from '../../platform/db/core.pg.ts'
import { creditBatches } from '../billing/schema.pg.ts'

const { owned } = ownership(users, workspaces)

export const tasks = table('tasks', {
  ...owned(), kind: text('kind', { enum: ['image', 'text', 'music', 'video'] }).notNull(),
  style: text('style').notNull(), prompt: text('prompt').notNull(), cost: integer('cost').notNull(),
  status: text('status', { enum: ['pending', 'succeeded', 'failed'] }).notNull(),
  chatModel: text('chat_model'), output: text('output'), error: text('error'), conversationId: text('conversation_id'),
  provider: text('provider'), predictionId: text('prediction_id'), createdAt: created(),
  dispatchedAt: time('dispatched_at'), pollingAt: time('polling_at'), progress: text('progress'), nextPollAt: time('next_poll_at'), finishedAt: time('finished_at'),
}, t => [index('tasks_workspace_created').on(t.workspaceId, t.createdAt), index('tasks_status_created').on(t.status, t.createdAt),
  index('tasks_conversation').on(t.workspaceId, t.userId, t.conversationId, t.createdAt, t.id)])

export const taskHolds = table('task_holds', {
  taskId: text('task_id').notNull().references(() => tasks.id),
  batchId: text('batch_id').notNull().references(() => creditBatches.id), amount: integer('amount').notNull(),
}, t => [primaryKey({ columns: [t.taskId, t.batchId] }), check('hold_amount', sql`amount > 0`)])

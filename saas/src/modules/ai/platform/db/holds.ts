import { sql, type SQL } from 'drizzle-orm'
import type { Task } from '../../domain/model.ts'
import type { Selection } from '../../../../platform/db/select.ts'
import type { ModuleStore } from '../../../../platform/module.ts'
import { dispatchTimeout, taskTimeout, taskTimedOut, timeout } from '../../domain/settlement.ts'

const newest = sql`ORDER BY created_at DESC, id DESC`
const overdue = (now: number) => sql`status='pending' AND COALESCE(dispatched_at, created_at) <
  CASE WHEN dispatched_at IS NOT NULL AND COALESCE(prediction_id, '') = ''
    THEN CAST(${now - dispatchTimeout} AS BIGINT) ELSE CAST(${now - taskTimeout} AS BIGINT) END`

export async function taskRows(q: Selection, where: SQL, holds: boolean) {
  const rows = await q.repo.list<Task>('tasks', sql`WHERE ${where} ${newest}`)
  for (const task of rows) task.holds = []
  if (holds && rows.length) {
    const links = await q.repo.list<Task['holds'][number] & { taskId: string }>(
      'taskHolds', sql`WHERE task_id IN (SELECT id FROM tasks WHERE ${where})`)
    const tasks = new Map(rows.map(task => [task.id, task]))
    for (const { taskId, ...hold } of links) tasks.get(taskId)?.holds.push(hold)
  }
  q.s.domain.tasks = rows
}

export const creditHolds: NonNullable<ModuleStore['creditHolds']> = {
  async load(q, id, workspace, options) {
    const conditions = q.db.mode === 'production' ? [overdue(q.now)] : []
    if (options.task) conditions.push(sql`id=${options.task} OR id IN (SELECT id FROM tasks WHERE workspace_id=${workspace}
      AND status='succeeded' AND conversation_id IN (SELECT conversation_id FROM tasks WHERE id=${options.task}
        AND workspace_id=${workspace}) ${newest} LIMIT 12)`)
    // 续写只需确认归属和在途轮次。删除时加载完整对话及其预占明细。
    if (options.chat) {
      const chat = sql`workspace_id=${workspace} AND user_id=${id} AND conversation_id=${options.chat}`
      conditions.push(options.deleteChat ? chat : sql`(${chat} AND status='pending') OR
        id=(SELECT id FROM tasks WHERE ${chat} ${newest} LIMIT 1)`)
    }
    if (options.order) conditions.push(sql`status='pending' AND id IN (SELECT task_id FROM task_holds
      WHERE batch_id IN (SELECT id FROM credit_batches WHERE order_id=${options.order}))`)
    if (!conditions.length) return
    const where = sql`workspace_id=${workspace} AND (${sql.join(conditions, sql` OR `)})`
    await taskRows(q, where, true)
    if (q.s.domain.tasks.some(task => task.status === 'pending')) {
      // 余额已耗尽的批次也须载入，失败释放时才能按原批次退回。
      return sql`id IN (SELECT batch_id FROM task_holds WHERE task_id IN
        (SELECT id FROM tasks WHERE ${where} AND status='pending'))`
    }
  },
  reserved(workspace) {
    return sql`(SELECT COALESCE(SUM(cost),0) FROM tasks WHERE workspace_id=${workspace} AND status='pending')`
  },
  async due(repo, now) {
    const rows = await repo.rows(sql`SELECT DISTINCT user_id FROM tasks WHERE ${overdue(now)} LIMIT 8`)
    return rows.map(row => String(row.user_id))
  },
  release(s, now) {
    for (const task of s.tasks) {
      if (task.status === 'pending' && taskTimedOut(task, now)) timeout(s, task, now)
    }
  },
}

import { sql } from 'drizzle-orm'
import { check, historySize } from '../../domain/model.ts'
import type { ConversationSummary, Task } from './domain/model.ts'
import { render } from './domain/render.ts'
import type { Filter } from '../../domain/query.ts'
import type { Repo } from '../../platform/db/repo.ts'
import { list, type SearchModule } from '../../platform/db/search-types.ts'

const taskFields = sql`id,user_id,kind,status,cost,prompt,style,output,error,progress,provider,chat_model,conversation_id,created_at,finished_at`

// 先分页会话，再按首轮时间和编号取标题。相同毫秒的轮次也有确定的顺序。
export async function conversationPage(repo: Repo, workspace: string, user: string, filter: Filter) {
  const { id, limit = historySize, offset = 0 } = filter
  const mine = sql`workspace_id=${workspace} AND user_id=${user}`
  if (id) {
    const from = sql`FROM tasks WHERE ${mine} AND conversation_id=${id}`
    const [row] = await repo.rows(sql`SELECT prompt AS title, (SELECT COUNT(*) ${from}) AS n
      ${from} ORDER BY created_at, id LIMIT 1`)
    check(row, '对话不存在', 404)
    const turns = await repo.list<Task>('tasks', sql`WHERE ${mine} AND conversation_id=${id}
      ORDER BY created_at DESC,id DESC LIMIT ${limit} OFFSET ${offset}`, taskFields)
    return { id, title: row.title, total: Number(row.n), turns: turns.reverse().map(render) }
  }
  const source = sql`FROM tasks WHERE ${mine} AND conversation_id IS NOT NULL`
  const [count] = await repo.rows(sql`SELECT COUNT(DISTINCT conversation_id) AS n ${source}`)
  return { total: Number(count.n), items: await conversationRows(repo, workspace, user, limit, offset) }
}

export async function conversationRows(repo: Repo, workspace: string, user: string, limit: number, offset = 0) {
  const mine = sql`workspace_id=${workspace} AND user_id=${user}`
  const source = sql`FROM tasks WHERE ${mine} AND conversation_id IS NOT NULL`
  const rows = await repo.rows(sql`SELECT c.*, (SELECT prompt FROM tasks WHERE ${mine}
      AND conversation_id=c.id AND created_at=c.created_at ORDER BY id LIMIT 1) AS title
    FROM (SELECT conversation_id AS id, COUNT(*) AS turn_count, MIN(created_at) AS created_at,
      MAX(created_at) AS updated_at ${source} GROUP BY conversation_id
      ORDER BY updated_at DESC, conversation_id DESC LIMIT ${limit} OFFSET ${offset}) c
    ORDER BY c.updated_at DESC, c.id DESC`)
  return rows.map((row): ConversationSummary => ({
    id: String(row.id), title: String(row.title), turnCount: Number(row.turn_count),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  }))
}

export default {
  lists: {
    'ai.tasks': () => list('tasks', sql`id,user_id,kind,status,cost,created_at,finished_at,progress,provider`,
      ['id', 'user_id', 'kind', 'status', 'provider'], { account: 'name' }),
  },
  history: {
    tasks: {
      source: mine => sql`FROM tasks ${mine} AND conversation_id IS NULL`,
      fields: taskFields,
      project: row => render(row as Task),
    },
  },
} satisfies SearchModule

import { enabled } from '../product.ts'
import { sql } from 'drizzle-orm'
import { predict, pollLease } from '../providers/models.ts' // @only ai
import type { Queue } from '../providers/queue.ts' // @only ai
import { write } from './db/select.ts'
import { access } from './db/repo.ts'
import { check, context, type Settings } from './model.ts'
import { requestSettings } from './settings.ts'
import type { RelationalDb } from './storage.ts'

// 决策依据来自数据库，定时器/cron 只负责唤醒。空白沙盒绝不触发上游调用。
export async function resumeTasks(db: RelationalDb, deployment: Settings) {
  // @module ai
  if (!enabled('ai') || deployment.TENON_SANDBOX === 'true' || db.mode !== 'production') return
  const now = Date.now()
  const due = await access(db, repo => repo.rows(sql`SELECT t.id,t.user_id,t.provider FROM tasks t
    JOIN workspaces w ON w.id=t.workspace_id AND w.kind='personal' AND w.owner_user_id=t.user_id
    JOIN users u ON u.id=t.user_id AND u.disabled_at IS NULL
    WHERE t.status='pending' AND t.provider IN ('replicate','fal','kie') AND t.prediction_id IS NOT NULL
      AND COALESCE(t.progress,'') NOT IN ('storing','legacy_inflight') AND COALESCE(t.next_poll_at,0)<=${now}
      AND (t.polling_at IS NULL OR t.polling_at<=${now - pollLease})
    ORDER BY COALESCE(t.next_poll_at,t.created_at),t.id LIMIT 4`))
  if (!due.length) return
  const env = await requestSettings(db, deployment)
  for (const row of due) {
    const userId = String(row.user_id), taskId = String(row.id)
    try {
      await predict(env, fn => write(db, async q => {
        await q.users(sql`WHERE id=${userId}`)
        check(q.s.users.length === 1 && !q.s.disabled[userId], '账户不可用', 403)
        await q.wallet(userId, { task: taskId })
      }, s => fn(s.domain, context(s, env, s.users[0])), { workspaces: [], queueKey: userId }),
      taskId, row.provider as Queue, true)
    } catch { console.error('异步作品进度暂未确认') }
  }
  // @end
}

export function startTaskTimer(db: RelationalDb, settings: Settings) {
  if (!enabled('ai') || db.mode !== 'production') return
  let active = false
  setInterval(() => {
    if (active) return
    active = true
    void resumeTasks(db, settings).catch(() => console.error('暂时无法检查异步作品')).finally(() => { active = false })
  }, 15_000).unref()
}

import { loadWallet } from '../billing/platform/db/wallet.ts'
import { errorText, requestLanguage } from '../../platform/request-locale.ts'
import { sql } from 'drizzle-orm'
import { predict, pollLease, runModel } from './providers/models.ts'
import type { Queue } from './providers/queue.ts'
import { write } from '../../platform/db/select.ts'
import { readOnly, type Repo } from '../../platform/db/repo.ts'
import { check, context, type Settings } from '../../platform/model.ts'
import { requestSettings } from '../../platform/settings.ts'
import type { RelationalDb } from '../../platform/storage.ts'

import { object } from '../../providers/http.ts'
import type { ProviderModule } from '../../providers/types.ts'

// 决策依据来自数据库，定时器/cron 只负责唤醒。空白沙盒绝不触发上游调用。
export async function resume(db: RelationalDb, deployment: Settings) {
  if (deployment.TENON_SANDBOX === 'true' || db.mode !== 'production') return
  const now = Date.now()
  const due = await readOnly(db, repo => repo.rows(sql`SELECT t.id,t.user_id,t.provider FROM tasks t
    JOIN workspaces w ON w.id=t.workspace_id AND w.kind='personal' AND w.owner_user_id=t.user_id
    JOIN users u ON u.id=t.user_id AND u.disabled_at IS NULL
    WHERE t.status='pending' AND t.provider IN ('replicate','fal','kie') AND t.prediction_id IS NOT NULL
      AND COALESCE(t.next_poll_at,0)<=${now}
      AND (t.polling_at IS NULL OR t.polling_at<=${now - pollLease})
    ORDER BY COALESCE(t.next_poll_at,t.created_at),t.id LIMIT 4`), {workspaces: []})
  if (!due.length) return
  const env = await requestSettings(db, deployment)
  for (const row of due) {
    const userId = String(row.user_id), taskId = String(row.id)
    try {
      await predict(env, fn => write(db, async q => {
        await q.users(sql`WHERE id=${userId}`)
        check(q.s.users.length === 1 && !q.s.disabled[userId], '账户不可用', 403)
        await loadWallet(q, userId, { task: taskId })
      }, s => fn(s.domain, context(s, env, s.users[0])), { workspaces: [], queueKey: userId }),
      taskId, row.provider as Queue, true)
    } catch { console.error('异步作品进度暂未确认') }
  }
}

export async function health(repo: Repo, now: number, queues: Record<string, number>, alerts: string[]) {
  const [tasks] = await repo.rows(sql`SELECT
    COUNT(CASE WHEN status='pending' THEN 1 END) AS pending,
    COUNT(CASE WHEN status='pending' AND prediction_id IS NOT NULL
      AND COALESCE(next_poll_at,created_at)<${now - 180_000} AND COALESCE(polling_at,0)<${now - 180_000} THEN 1 END) AS late,
    COUNT(CASE WHEN progress='storage_unconfirmed' AND finished_at>=${now - 86_400_000} THEN 1 END) AS uncertain,
    COUNT(CASE WHEN status='failed' AND finished_at>=${now - 86_400_000} THEN 1 END) AS failed FROM tasks`)
  Object.assign(queues, { aiPending: Number(tasks.pending), aiLateChecks: Number(tasks.late),
    aiStorageUnconfirmed: Number(tasks.uncertain), aiFailed24h: Number(tasks.failed) })
  if (queues.aiLateChecks) alerts.push('check_ai_timer_and_configuration')
  if (queues.aiStorageUnconfirmed) alerts.push('review_storage_without_resubmitting')
  if (queues.aiFailed24h) alerts.push('review_recent_ai_failures')
}

export const prepare: ProviderModule['prepare'] = async (q, userId, target) => {
  check(userId && 'taskId' in target && typeof target.taskId === 'string', '请求字段无效')
  await loadWallet(q, userId, {task:target.taskId.trim()})
}

export const handle: ProviderModule['handle'] = async (_path, request, raw, env, mutate) => {
  const result = await runModel(env, mutate, object(JSON.parse(raw)))
  if (result.error) result.error = errorText(result.error, requestLanguage(request))
  return Response.json(result)
}

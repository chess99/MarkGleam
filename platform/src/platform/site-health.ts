import { sql } from 'drizzle-orm'
import { enabled, product } from '../product.ts'
import type { Repo } from './db/repo.ts'

export async function siteHealth(repo: Repo, mode: string, now: number) {
  const [deliveries] = await repo.rows(sql`SELECT COUNT(CASE WHEN status='pending' THEN 1 END) AS pending,
    COUNT(CASE WHEN status='failed' THEN 1 END) AS failed FROM outbox_deliveries`)
  const queues: Record<string, number> = { notificationPending: Number(deliveries.pending),
    notificationFailed: Number(deliveries.failed) }
  const alerts: string[] = []
  if (queues.notificationFailed) alerts.push('review_failed_notifications')
  // @module ai
  if (enabled('ai')) {
    const [tasks] = await repo.rows(sql`SELECT
      COUNT(CASE WHEN status='pending' THEN 1 END) AS pending,
      COUNT(CASE WHEN status='pending' AND prediction_id IS NOT NULL AND COALESCE(progress,'') NOT IN ('storing','legacy_inflight')
        AND COALESCE(next_poll_at,created_at)<${now - 180_000} AND COALESCE(polling_at,0)<${now - 180_000} THEN 1 END) AS late,
      COUNT(CASE WHEN progress='storage_unconfirmed' AND finished_at>=${now - 86_400_000}
        OR status='pending' AND progress IN ('storing','legacy_inflight') AND polling_at<${now - 90_000} THEN 1 END) AS uncertain,
      COUNT(CASE WHEN status='failed' AND finished_at>=${now - 86_400_000} THEN 1 END) AS failed FROM tasks`)
    Object.assign(queues, { aiPending: Number(tasks.pending), aiLateChecks: Number(tasks.late),
      aiStorageUnconfirmed: Number(tasks.uncertain), aiFailed24h: Number(tasks.failed) })
    if (queues.aiLateChecks) alerts.push('check_ai_timer_and_configuration')
    if (queues.aiStorageUnconfirmed) alerts.push('review_storage_without_resubmitting')
    if (queues.aiFailed24h) alerts.push('review_recent_ai_failures')
  }
  // @end
  return { brand: product.brand, mode, checkedAt: now, status: alerts.length ? 'attention' : 'ok', queues, alerts }
}

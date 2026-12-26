import { sql } from 'drizzle-orm'
import { activeProviders } from '../providers/index.ts'
import { product } from '../product.ts'
import type { Repo } from './db/repo.ts'

// 仅在停卖期间读取一次全站汇总。已关闭入口的历史任务和审批也可能尚未结清。
async function openBusiness(repo: Repo, now: number) {
  const refund = repo.pg ? sql`checkout_json::jsonb -> 'refund' ->> 'state'` : sql`json_extract(checkout_json,'$.refund.state')`
  const [row] = await repo.rows(sql`SELECT
    (SELECT count(*) FROM orders WHERE status='pending') AS pending,
    (SELECT count(*) FROM subscriptions WHERE expires_at>${now}) AS subscriptions,
    (SELECT count(*) FROM orders WHERE COALESCE(${repo.json('stripe_refund_json','state')},${refund})
      IN ('unknown','pending','partial','review')) AS refunds,
    (SELECT count(*) FROM tasks WHERE status='pending') AS tasks,
    (SELECT count(*) FROM approvals WHERE status='pending') AS approvals`)
  return {
    pendingOrders: Number(row.pending),
    activeSubscriptions: Number(row.subscriptions),
    refundsToReview: Number(row.refunds),
    pendingTasks: Number(row.tasks),
    pendingApprovals: Number(row.approvals),
  }
}

export async function siteHealth(repo: Repo, mode: string, now: number, salesPaused = false) {
  const [deliveries] = await repo.rows(sql`SELECT COUNT(CASE WHEN status='pending' THEN 1 END) AS pending,
    COUNT(CASE WHEN status='failed' THEN 1 END) AS failed FROM outbox_deliveries`)
  const queues: Record<string, number> = { notificationPending: Number(deliveries.pending),
    notificationFailed: Number(deliveries.failed) }
  const alerts: string[] = []
  if (queues.notificationFailed) alerts.push('review_failed_notifications')
  for (const module of activeProviders()) await module.health?.(repo, now, queues, alerts)
  return { brand: product.brand, mode, checkedAt: now, status: alerts.length ? 'attention' : 'ok', queues, alerts,
    ...(salesPaused && {sales: await openBusiness(repo, now)}) }
}

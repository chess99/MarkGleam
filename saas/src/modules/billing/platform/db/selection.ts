import { sql } from 'drizzle-orm'
import { product } from '../../../../product.ts'
import { seedKey } from './catalog.ts'
import type { Plan, Order } from '../../domain/model.ts'
import { decode } from '../../../../platform/db/repo.ts'
import type { Selection } from '../../../../platform/db/select.ts'

const newest = sql`ORDER BY created_at DESC, id DESC`

export async function latestMembership(q: Selection, workspace: string) {
  const plan = product.lifetime ? sql`AND plan_id=${product.lifetime.id}` : sql`AND expires_at IS NOT NULL`
  q.s.domain.memberships = await q.repo.list('memberships', sql`WHERE workspace_id=${workspace} ${plan}
    AND (expires_at IS NULL OR starts_at IS NULL OR expires_at>starts_at)
    ORDER BY expires_at DESC NULLS FIRST, created_at DESC, id DESC LIMIT 1`)
}

export async function lifetimePurchase(q: Selection, workspace: string, planId: string) {
  await latestMembership(q, workspace)
  q.s.domain.orders = await q.repo.list('orders', sql`WHERE workspace_id=${workspace} AND plan_id=${planId}
    AND status IN ('paid','pending')`)
}

export async function accessRights(q: Selection, workspace: string) {
  const d = q.s.domain, mine = sql`WHERE workspace_id=${workspace}`
  if (product.lifetime) {
    // 权益不依赖历史列表分页、商品是否下架或其他订单的退款时间。
    const [order] = await q.repo.list<Order>('orders', sql`${mine} AND plan_id=${product.lifetime.id}
      ORDER BY CASE status WHEN 'paid' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, created_at DESC, id DESC LIMIT 1`)
    d.lifetimeOrder = order
  }
  d.trials = await q.repo.list('trialInvitations', sql`${mine} AND status='active' AND expires_at>${q.now} ${newest} LIMIT 1`)
  await latestMembership(q, workspace)
}

export async function catalogPreview(q: Selection) {
  await catalogPage(q, await q.repo.list('plans', sql`ORDER BY sort_order, id`,
    sql`id,name,price,cny_price,credits,"interval",enabled`), true)
}

export async function catalogPage(q: Selection, items: Plan[], preview: boolean) {
  const d = q.s.domain
  d.catalog = items
  if (items.length || !preview) return
  const [row] = await q.repo.rows(sql`SELECT 1 FROM app_config WHERE key=${seedKey}`)
  q.repo.window?.guard(sql`EXISTS(SELECT 1 FROM app_config WHERE key=${seedKey}) = ${Number(!!row)}`)
  if (!row) delete d.catalog
}

export async function plan(q: Selection, id: string) {
  const rows = await q.repo.rows(sql`SELECT * FROM plans WHERE id=${id}`)
  q.s.domain.catalog = rows.map(row => decode(row) as Plan)
  // 校验实际报价，包括停卖、币种和权益。不能只依赖读阶段的审批快照。
  const [row] = rows
  q.repo.window?.guard(row
    ? sql`EXISTS (SELECT 1 FROM plans WHERE ${sql.join(Object.entries(row).map(([k, v]) => sql`${sql.identifier(k)} IS ${v}`), sql` AND `)})`
    : sql`NOT EXISTS (SELECT 1 FROM plans WHERE id=${id})`)
}

import { sql, type SQL } from 'drizzle-orm'
import type { Order } from '../../domain/model.ts'
import { settlementOwners } from '../../../../contracts/modules.ts'
import type { Target } from '../../../../providers/types.ts'
import { enabled } from '../../../../product.ts'
import type { Selection } from '../../../../platform/db/select.ts'
import { moduleStores } from '../../../../platform/modules.ts'
import { loadWallet } from './wallet.ts'

const newest = sql`ORDER BY created_at DESC, id DESC`
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const unique = (rows: Order[]) => [...new Map(rows.map(row => [row.id, row])).values()]

export async function loadSettlement(q: Selection, condition: SQL, invoice?: { invoiceId?: string; stripeId?: string }) {
  const d = q.s.domain
  // PostgreSQL 先锁定收款行，避免并发入账先插入批次再升级订单外键锁。
  d.orders = await q.owned('orders', sql`WHERE ${condition} ${q.repo.pg ? sql`FOR UPDATE` : sql``}`)
  const row = d.orders[0]
  if (!row) return
  const id = row.userId, w = await q.space(id)
  if (row.credits) await loadWallet(q, id, row.status === 'paid' && !invoice?.invoiceId ? { order: row.id } : {})
  if (row.interval !== 'once') {
    d.subscriptions = await q.repo.list('subscriptions', sql`WHERE workspace_id=${w} AND
      (id=${row.subscriptionId ?? null} OR stripe_id=${invoice?.stripeId ?? null} OR id IN
        (SELECT id FROM subscriptions WHERE workspace_id=${w} ${newest} LIMIT 1)) ${newest}`)
    if (row.subscriptionId || invoice?.invoiceId) {
      const others = await q.repo.list<Order>('orders',
        sql`WHERE workspace_id=${w} AND (subscription_id=${row.subscriptionId ?? null} OR invoice_id=${invoice?.invoiceId ?? null})`)
      d.orders = unique([...d.orders, ...others])
    }
  }
  const required = settlementOwners(row)
  for (const module of moduleStores) {
    if (enabled(module.name) || required.includes(module.name))
      await module.settlement?.(q, row, w, !!invoice?.invoiceId)
  }
}

export async function loadPayment(q: Selection, id: string | undefined, target: Exclude<Target, {taskId:unknown}>) {
  const d = q.s.domain
  if ('orderId' in target) {
    if (target.settlement) return loadSettlement(q, sql`id=${text(target.orderId)}`, target)
    d.orders = await q.repo.list('orders', sql`WHERE id=${text(target.orderId)} AND user_id=${id}`)
  } else if ('reference' in target) await loadSettlement(q, sql`reference=${target.reference}`)
  else if ('checkoutKey' in target) await loadSettlement(q, sql`${q.repo.json('checkout_json', 'key')}=${target.checkoutKey}`)
  else if ('sessionId' in target) {
    const match = sql`WHERE ${q.repo.json('checkout_json', 'sessionId')}=${target.sessionId}`
    d.orders = await q.owned('orders', match)
    // 过期回调可能没有对应订单，仅写系统审计。提交时再次确认仍未绑定。
    if (!d.orders.length && q.repo.window) {
      await q.repo.window.global()
      q.repo.window.guard(sql`NOT EXISTS (SELECT 1 FROM orders ${match})`)
    }
  } else if ('stripeId' in target) d.subscriptions = await q.owned('subscriptions', sql`WHERE stripe_id=${target.stripeId}`)
  else d.subscriptions = await q.repo.list('subscriptions', sql`WHERE user_id=${id} ${newest} LIMIT 1`)
}

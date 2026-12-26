import { sql, type SQL } from 'drizzle-orm'
import type { WalletScope } from '../../../../platform/module.ts'
import type { Selection } from '../../../../platform/db/select.ts'
import { holdStores } from '../../../../platform/modules.ts'

export async function loadWallet(q: Selection, id: string, options: WalletScope = {}) {
  const w = await q.space(id)
  const d = q.s.domain
  const held: SQL[] = []
  for (const provider of holdStores()) {
    const condition = await provider.load(q, id, w, options)
    if (condition) held.push(sql`OR (${condition})`)
  }
  const order = options.order ? sql`OR order_id=${options.order}` : sql``
  d.batches = await q.repo.list('creditBatches', sql`WHERE workspace_id=${w} AND (remaining>0 ${sql.join(held, sql` `)} ${order} ${options.batch ? sql`OR id=${options.batch}` : sql``})
    ORDER BY expires_at ASC NULLS LAST, created_at ASC, id ASC`)
  const [sum] = await q.repo.rows(sql`SELECT COALESCE((SELECT balance FROM credit_balances WHERE workspace_id=${w}),0) AS balance`)
  d.openingBalance = Number(sum.balance)
}

export async function walletTotals(q: Selection, workspace: string) {
  const repo = q.repo, d = q.s.domain
  const mine = sql`WHERE workspace_id=${workspace}`
  const reserved = sql.join([sql`0`, ...holdStores().map(store => store.reserved(workspace))], sql` + `)
  const [wallet] = await repo.rows(sql`SELECT
    (SELECT COALESCE((SELECT balance FROM credit_balances ${mine}),0)) -
    (SELECT COALESCE(SUM(remaining),0) FROM credit_batches ${mine} AND expires_at<=${q.now}) AS balance,
    ${reserved} AS reserved`)
  d.walletTotals = { balance: Number(wallet.balance), reserved: Number(wallet.reserved) }
}

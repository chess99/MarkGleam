import { sql } from 'drizzle-orm'
import type { Order } from '../../../billing/domain/model.ts'
import type { Selection } from '../../../../platform/db/select.ts'

const newest = sql`ORDER BY created_at DESC, id DESC`

export async function commissionTotals(q: Selection, id: string, workspace: string) {
  const repo = q.repo, d = q.s.domain, mine = sql`WHERE workspace_id=${workspace}`
  const [account] = await repo.rows(sql`SELECT
    (SELECT COUNT(*) FROM referrals WHERE invited_by=${id}) AS invited,
    (SELECT COALESCE(SUM(amount),0) FROM withdrawals ${mine} AND status='pending') AS pending,
    (SELECT COALESCE(SUM(amount),0) FROM withdrawals ${mine} AND status='paid') AS paid,
    COALESCE(SUM(CASE WHEN unlock_at>${q.now} THEN amount ELSE 0 END),0) AS frozen,
    COALESCE(SUM(CASE WHEN unlock_at>${q.now} THEN 0 ELSE amount END),0) AS earned
    FROM (SELECT CAST(${repo.json('commission_json', 'amount')} AS BIGINT) AS amount,
      CAST(${repo.json('commission_json', 'availableAt')} AS BIGINT) AS unlock_at
      FROM orders WHERE status='paid' AND currency='USD' AND ${repo.json('commission_json', 'userId')}=${id}) AS commissions`)
  d.affiliateTotals = { invited: Number(account.invited), pending: Number(account.pending), paid: Number(account.paid),
    earned: Number(account.earned), frozen: Number(account.frozen) }
}

export async function commissions(q: Selection, id: string, refund?: Order) {
  const w = await q.space(id)
  await commissionTotals(q, id, w)
  await q.config('affiliatePolicy')
  if (!refund?.commission) return
  const totals = q.s.domain.affiliateTotals!
  const deficit = totals.pending + totals.paid - totals.earned +
    ((refund.commission.availableAt ?? 0) <= q.now ? refund.commission.amount : 0)
  if (deficit <= 0) return
  // 仅取需要撤销的最近几笔待处理申请。已打款明细不进入退款事务。
  q.s.domain.withdrawals = await q.repo.list('withdrawals', sql`WHERE id IN (
    SELECT id FROM (SELECT id, SUM(amount) OVER (ORDER BY created_at DESC,id DESC) - amount AS prior
      FROM withdrawals WHERE workspace_id=${w} AND status='pending') ranked
    WHERE prior < CAST(${deficit} AS BIGINT)) ${newest}`)
}

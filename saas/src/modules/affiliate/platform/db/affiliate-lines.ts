import { sql } from 'drizzle-orm'
import type { Filter } from '../../../../domain/queries.ts'
import { reportBounds, type ReportInput } from '../../../billing/platform/db/period-report.ts'
import { check } from '../../../../domain/model.ts'
import type { Repo } from '../../../../platform/db/repo.ts'

export async function payoutExport(repo: Repo, input: ReportInput) {
  const {from,until} = reportBounds(input)
  const rows = await repo.rows(sql`SELECT w.id,w.user_id,w.created_at,w.amount,w.status,
    p.created_at AS paid_at,p.reference FROM withdrawals w LEFT JOIN affiliate_payments p ON p.id=w.id
    WHERE w.created_at>=${from} AND w.created_at<${until} ORDER BY w.created_at,w.id LIMIT 5001`)
  check(rows.length <= 5000, '记录超过 5000 条，请缩小日期范围', 400)
  return {items: rows.map(r => ({id:String(r.id), partnerId:String(r.user_id), requestedAt:Number(r.created_at),
    currency:'USD', amount:Number(r.amount), status:String(r.status), paidAt:r.paid_at==null?null:Number(r.paid_at),
    reference:r.reference??null}))}
}

// 注册时归因，一张订单一个商品行。已支付佣金的历史分摊缺失时只展示可核对的行。
export async function affiliateLines(repo: Repo, {userId, query, limit=25, offset=0}: Filter, now: number) {
  const earner = repo.json('commission_json','userId')
  const channel = repo.json('commission_json','channelId')
  const source = sql`FROM orders o LEFT JOIN referrals r ON r.user_id=o.user_id
    LEFT JOIN affiliate_sources s ON s.user_id=o.user_id
    LEFT JOIN affiliate_channels c ON c.id=COALESCE(${channel},s.channel_id)
    WHERE o.paid_at IS NOT NULL AND COALESCE(${earner},r.invited_by) IS NOT NULL`
  if (userId) source.append(sql` AND COALESCE(${earner},r.invited_by)=${userId}`)
  if (query) {
    const q = '%'+query.toLowerCase().replace(/[!%_]/g,'!$&')+'%'
    source.append(sql` AND (LOWER(o.id) LIKE ${q} ESCAPE '!' OR LOWER(c.label) LIKE ${q} ESCAPE '!' OR LOWER(o.plan_id) LIKE ${q} ESCAPE '!')`)
  }
  const [count] = await repo.rows(sql`SELECT COUNT(*) AS n ${source}`)
  const rows = await repo.rows(sql`SELECT o.id, o.plan_id, o.amount, o.currency, o.status,o.paid_at,o.refunded_at,
    COALESCE(${earner},r.invited_by) AS partner_id, c.label, c.id AS channel_id,
    ${repo.json('commission_json','amount')} AS commission, ${repo.json('commission_json','availableAt')} AS unlock,
    ${repo.json('commission_json','basisPoints')} AS bps,
    (SELECT COALESCE(SUM(a.amount),0) FROM affiliate_allocations a WHERE a.order_id=o.id) AS allocated
    ${source} ORDER BY o.paid_at DESC,o.id DESC LIMIT ${limit} OFFSET ${offset}`)
  return {total: Number(count.n), items: rows.map(r => {
    const amount=Number(r.commission??0), paidOut=Number(r.allocated), availableAt=Number(r.unlock??0)
    return {orderId: r.id, planId: r.plan_id, saleAmount:Number(r.amount), currency:r.currency, partnerId:r.partner_id,
      channel:r.label ?? null, channelId:r.channel_id ?? null, paidAt:Number(r.paid_at), refundedAt:r.refunded_at==null?null:Number(r.refunded_at),
      basisPoints:r.bps==null?null:Number(r.bps), commission:amount, paidOut, availableAt,
      status: !amount?'ineligible':r.status==='refunded'?'reversed':availableAt>now?'frozen':paidOut>=amount?'paid-out':paidOut?'partly-paid':'accrued',
    }
  })}
}

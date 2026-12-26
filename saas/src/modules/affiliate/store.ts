import queries from './search.ts'
import { sql } from 'drizzle-orm'
import { eligibleReferral } from '../../platform/acquisition.ts'
import { check } from '../../platform/model.ts'
import type { ModuleQuery, ModuleStore } from '../../platform/module.ts'
import { commissionTotals, commissions } from './platform/db/commissions.ts'
import { affiliateLines, payoutExport } from './platform/db/affiliate-lines.ts'
import type { ReportInput } from '../billing/platform/db/period-report.ts'
import type { Filter } from '../../domain/query.ts'
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const newest = sql`ORDER BY created_at DESC, id DESC`

const lines: ModuleQuery = ({ q, raw }) => affiliateLines(q.repo, raw as Filter, q.now)

export default {
  name: 'affiliate',
  search: queries,
  async prepareSignup(q, ref) {
    const code = text(ref).toUpperCase()
    if (code) {
      const eligible=eligibleReferral(code)
      const [row]=await q.repo.rows(eligible)
      q.repo.window?.guard(sql`EXISTS(${eligible}) = ${row ? 1 : 0}`)
      if (row) {
        await q.space(String(row.user_id))
        if (code.startsWith('CH-')) q.s.domain.channels = await q.repo.list('affiliateChannels', sql`WHERE id=${code} AND status='active'`)
        else q.s.domain.referrals = await q.repo.list('referrals', sql`WHERE code=${code}`)
      }
    }
  },
  async closeAccount(q, _id, space) {
    check(!(await q.repo.rows(sql`SELECT 1 FROM withdrawals WHERE workspace_id=${space} AND status='pending' LIMIT 1`)).length,
      '请先处理待结算的提现',409)
  },
  async workspace(q, { id, workspace, needs, first }) {
    if (!needs('/settings/affiliates')) return
    await commissionTotals(q, id, workspace)
    q.s.domain.referrals = await q.repo.list('referrals', sql`WHERE user_id=${id}`)
    q.s.domain.withdrawals = await first('withdrawals')
  },
  async settlement(q, row, w, renewal) {
    const d = q.s.domain, id = row.userId
    if (row.status === 'pending' || renewal) {
      d.referrals = await q.repo.list('referrals', sql`WHERE user_id=${id}`)
      if (d.referrals[0]?.invitedBy) {
        // 同时锁定推广人的账户：付款、退款和线下打款不可基于不一致的余额。
        await q.space(d.referrals[0].invitedBy)
        d.sources = await q.repo.list('affiliateSources', sql`WHERE user_id=${id}`)
        await q.config('affiliatePolicy')
        const [count] = await q.repo.rows(sql`SELECT COUNT(*) AS n FROM orders WHERE workspace_id=${w}
          AND currency='USD' AND paid_at IS NOT NULL`)
        d.paidCount = Number(count.n)
      }
    } else if (row.commission) await commissions(q, row.commission.userId, row)
  },
  queries: {
    'affiliate.payoutExport': ({ q, raw }) => payoutExport(q.repo, raw as ReportInput),
    'affiliate.myLines': lines,
    'affiliate.lines': lines,
    async 'affiliate.portal'({ q, raw, userId }) {
      const counts = await q.repo.rows(sql`SELECT c.id, COUNT(DISTINCT s.user_id) AS signups,COUNT(o.id) AS orders,
        COUNT(DISTINCT o.user_id) AS buyers FROM affiliate_channels c
        LEFT JOIN affiliate_sources s ON s.channel_id=c.id LEFT JOIN orders o ON o.user_id=s.user_id AND o.paid_at IS NOT NULL
        WHERE c.user_id=${userId} GROUP BY c.id`)
      return {...raw as object, stats:Object.fromEntries(counts.map(r=>[String(r.id),{
        signups:Number(r.signups),orders:Number(r.orders),buyers:Number(r.buyers)}]))}
    },
  },
  async page(q, { route, publicOnly, admin, summaryOnly }) {
    if (!publicOnly && !summaryOnly && (route === undefined || route === '/settings/affiliates' || (admin && route === '/admin/affiliate'))) await q.config('affiliatePolicy')
  },
  async prepare(q, name, input, id) {
    const { repo } = q, d = q.s.domain, item = text(input.id)
    switch (name) {
      case 'affiliate.review':
        d.partners = await q.owned('affiliatePartners', sql`WHERE id=${item}`)
        break
      case 'affiliate.portal': case 'affiliate.apply': case 'affiliate.channel': case 'affiliate.channelState':
        await q.space(id)
        d.partners = await repo.list('affiliatePartners', sql`WHERE user_id=${id} ${newest} LIMIT 1`)
        d.channels = await repo.list('affiliateChannels', sql`WHERE user_id=${id} ${newest}`)
        break
      case 'affiliate.configure':
        await repo.window?.global()
        return q.config('affiliatePolicy')
      case 'affiliate.withdraw': return commissions(q, id)
      case 'affiliate.decide':
        d.withdrawals = await q.owned('withdrawals', sql`WHERE id=${item}`)
        if (d.withdrawals[0]?.status === 'pending' && input.approve) {
          const owner = d.withdrawals[0].userId
          await commissions(q, owner)
          const payout = d.withdrawals[0]
          d.affiliatePayments = await repo.list('affiliatePayments',
            sql`WHERE id=${payout.id} OR reference=${text(input.reference) || null}`)
          // 一条查询按付款时间分配，数据库只返回实际用于本次打款的订单及可分配金额。
          const rows = await repo.rows(sql`WITH lots AS (
            SELECT id,paid_at,CAST(${repo.json('commission_json','amount')} AS BIGINT) -
              (SELECT COALESCE(SUM(a.amount),0) FROM affiliate_allocations a WHERE a.order_id=o.id) AS remaining
            FROM orders o WHERE ${repo.json('commission_json','userId')}=${owner} AND status='paid' AND currency='USD'
              AND COALESCE(CAST(${repo.json('commission_json','availableAt')} AS BIGINT),0)<=${q.now}
          ), ranked AS (
            SELECT *,SUM(remaining) OVER (ORDER BY paid_at,id)-remaining AS prior FROM lots WHERE remaining>0
          ) SELECT id, remaining FROM ranked WHERE prior<CAST(${payout.amount} AS BIGINT) ORDER BY paid_at,id`)
          d.payoutLots = rows.map(row => ({id: String(row.id), remaining:Number(row.remaining)}))
        }
        break
    }
  },
  bind(s, unit) {
    unit.save('affiliatePartners', () => s.domain.partners)
    unit.save('affiliateChannels', () => s.domain.channels)
    unit.append('affiliateSources', () => s.domain.sources)
    unit.append('affiliatePayments', () => s.domain.affiliatePayments)
    unit.append('affiliateAllocations', () => s.domain.allocations)
    unit.save('referrals', () => s.domain.referrals)
    unit.save('withdrawals', () => s.domain.withdrawals)
  },
  summary: [
    sql`(SELECT COUNT(*) FROM withdrawals WHERE status='pending') AS withdrawals`,
  ],
} satisfies ModuleStore

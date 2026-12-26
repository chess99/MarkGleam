import { sql, type SQL } from 'drizzle-orm'
import { check, day } from '../../../../domain/model.ts'
import { enabled } from '../../../../product.ts'
import type { Repo } from '../../../../platform/db/repo.ts'

import { originSummary } from '../../../../platform/acquisition.ts'

export type ReportInput = {start: string; end: string; zone: string}
function midnight(value: string, offset: number) {
  check(/^\d{4}-\d{2}-\d{2}$/.test(value), '日期格式应为 YYYY-MM-DD')
  const ts = Date.parse(value + 'T00:00:00Z')
  check(Number.isFinite(ts) && new Date(ts).toISOString().slice(0,10) === value, '日期不存在')
  return ts - offset
}

export function reportBounds({start, end, zone}: ReportInput) {
  check(zone === 'UTC' || zone === 'Asia/Shanghai', '请选择 UTC 或北京时间')
  const offset = zone === 'UTC' ? 0 : 8 * 3600_000
  const from = midnight(start, offset), until = midnight(end, offset) + day, span = until - from
  check(span >= day && span <= 366 * day && from >= Date.UTC(2000,0,1), '期间应为 2000 年以后、1 至 366 天')
  return {from, until, span, offset}
}

export async function periodReport(repo: Repo, input: ReportInput) {
  const {zone} = input
  const {from, until, span, offset} = reportBounds(input)
  const zero = () => ({payments: 0, refunds: 0, buyers: 0, paid: 0, refunded: 0, net: 0,
    commissionAccrued: 0, commissionReversed: 0, netCommission: 0, afterCommission: 0})
  async function summary(lo: number, hi: number) {
    const inPeriod = (field: SQL) => sql`(${field} >= ${lo} AND ${field} < ${hi})`
    const paid = inPeriod(sql`paid_at`), refunded = inPeriod(sql`refunded_at`)
    const commission = enabled('affiliate') ? sql`COALESCE(CAST(${repo.json('commission_json','amount')} AS BIGINT),0)` : sql`0`
    const currencies = {USD: zero(), CNY: zero()}
    const rows = await repo.rows(sql`SELECT currency,
      SUM(CASE WHEN ${paid} THEN 1 ELSE 0 END) AS payments,
      SUM(CASE WHEN ${refunded} THEN 1 ELSE 0 END) AS refunds,
      COUNT(DISTINCT CASE WHEN ${paid} THEN user_id ELSE NULL END) AS buyers,
      SUM(CASE WHEN ${paid} THEN amount ELSE 0 END) AS paid,
      SUM(CASE WHEN ${refunded} THEN amount ELSE 0 END) AS refunded,
      SUM(CASE WHEN ${paid} THEN ${commission} ELSE 0 END) AS accrued,
      SUM(CASE WHEN ${refunded} THEN ${commission} ELSE 0 END) AS reversed
      FROM orders WHERE ${paid} OR ${refunded} GROUP BY currency`)
    for (const r of rows) {
      check(r.currency === 'USD' || r.currency === 'CNY', '账本币种未知', 409)
      const paid = Number(r.paid), refunded = Number(r.refunded), accrued = Number(r.accrued), reversed = Number(r.reversed)
      const net = paid - refunded, netCommission = accrued - reversed
      currencies[r.currency] = {payments:Number(r.payments), refunds:Number(r.refunds), buyers:Number(r.buyers), paid, refunded, net,
        commissionAccrued: accrued, commissionReversed: reversed, netCommission, afterCommission: net - netCommission}
    }
    const [r] = await repo.rows(sql`SELECT COUNT(*) AS n FROM users WHERE ${inPeriod(sql`created_at`)}`)
    const date = (n: number) => new Date(n + offset).toISOString().slice(0,10)
    return {start: date(lo), end: date(hi-day), registrations: Number(r.n), origins: await originSummary(repo,lo,hi), currencies}
  }
  const current = await summary(from, until), previous = await summary(from - span, from)
  const comparison = (['USD','CNY'] as const).map(currency => {
    const a = current.currencies[currency], b = previous.currencies[currency]
    return {currency, netChange: a.net-b.net, netChangePct: b.net > 0 ? (a.net-b.net)*100/b.net : null,
      signals: [...(a.refunded > a.paid ? ['refunds-exceed-payments'] : []),
        ...(a.paid === 0 && b.payments > 0 ? ['no-payments-after-active-period'] : [])]}
  })
  return {zone, unit:'minor', current, previous, comparison, contributionKnown: enabled('affiliate'),
    unavailableCosts:['processor-fees','model-and-hosting','taxes'], profit: null}
}

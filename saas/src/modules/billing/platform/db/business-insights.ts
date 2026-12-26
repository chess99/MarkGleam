import { message } from '../../../../contracts/messages.ts'
import { sql, type SQL } from 'drizzle-orm'
import { check, day } from '../../../../domain/model.ts'
import type { Filter } from '../../../../domain/queries.ts'
import { decode, type Repo } from '../../../../platform/db/repo.ts'
import { reportBounds, type ReportInput } from './period-report.ts'

// Read only. The ledger includes effective-but-not-yet-posted expirations exactly once.
export async function businessRegister(repo: Repo, name: string, filter: Filter, now: number) {
  const ledger = name === 'billing.creditLedger'
  const source = ledger
    ? sql`(
    SELECT id,user_id,type AS status,reason,amount,source_id,created_at,'posted' AS evidence FROM credit_ledger
    UNION ALL SELECT id,user_id,'expire',${message('ledger.expire')},-remaining,id,expires_at,'effective' FROM credit_batches
      WHERE expires_at<=${now} AND remaining>0
  )`
    : sql`(
    SELECT id,user_id,plan_id,created_at,expires_at,canceled_at,
      CASE WHEN expires_at<=${now} THEN 'expired' WHEN canceled_at IS NOT NULL THEN 'ending' ELSE 'active' END AS status
    FROM subscriptions
  )`
  const terms: SQL[] = []
  if (filter.userId) terms.push(sql`user_id=${filter.userId}`)
  if (filter.status) terms.push(sql`status=${filter.status}`)
  if (filter.query) {
    const escaped = '%' + filter.query.toLowerCase().replace(/[!%_]/g, '!$&') + '%'
    // Search only fields returned by this operation, never email, provider IDs or private bodies.
    const fields = ledger ? ['id', 'user_id', 'source_id'] : ['id', 'user_id', 'plan_id']
    terms.push(
      sql`(${sql.join(
        fields.map((field) => sql`lower(${sql.identifier(field)}) LIKE ${escaped} ESCAPE '!'`),
        sql` OR `,
      )})`,
    )
  }
  const where = terms.length ? sql`WHERE ${sql.join(terms, sql` AND `)}` : sql``
  const rows = await repo.rows(sql`WITH entries AS (SELECT * FROM ${source} AS items ${where}),
    page AS (SELECT * FROM entries ORDER BY created_at DESC,id DESC LIMIT ${filter.limit ?? 25} OFFSET ${filter.offset ?? 0})
    SELECT page.*,totals.n FROM (SELECT COUNT(*) AS n FROM entries) totals LEFT JOIN page ON TRUE
    ORDER BY created_at DESC,id DESC`)
  return {
    total: Number(rows[0].n),
    items: rows.flatMap(({ n, ...row }) => (row.id == null ? [] : [decode(row)])),
  }
}

export async function signupCohorts(repo: Repo, input: ReportInput & { days: number; source?: string; country?: string }, now: number) {
  const { from, until, span, offset } = reportBounds(input)
  check(span <= 93 * day && [1, 7, 30, 90].includes(input.days), '注册期间最长 93 天；请选择有效观察窗')
  check(input.source === undefined || /^[a-z]{1,32}$/.test(input.source), '无效来源')
  check(input.country === undefined || /^(?:[A-Z]{2}|unknown)$/.test(input.country), '无效国家')
  const source = input.source ? sql`AND COALESCE(origin.source,'unknown')=${input.source}` : sql``
  const country = input.country ? sql`AND COALESCE(origin.country,'unknown')=${input.country}` : sql``
  const horizon = input.days * day
  // Every mature account receives the exact same elapsed observation time from its own signup.
  // A recurring paid order is a subset of paid accounts; credit use is an independent outcome.
  const rows = await repo.rows(sql`WITH cohort AS (
    SELECT u.id,u.created_at,u.created_at+${horizon} AS cutoff,
      CAST((u.created_at+${offset}) / ${day} AS BIGINT) AS bucket
    FROM users u LEFT JOIN signup_origins origin ON origin.id=u.id
    WHERE u.created_at>=${from} AND u.created_at<${until} AND u.created_at<=${now} ${source} ${country}
  ), mature AS (SELECT * FROM cohort WHERE cutoff<=${now}),
  orders_in_window AS (
    SELECT c.id,1 AS checkout,
      MAX(CASE WHEN o.amount>0 AND o.paid_at>=o.created_at AND o.paid_at<c.cutoff THEN 1 ELSE 0 END) AS paid,
      MAX(CASE WHEN o.amount>0 AND o.paid_at>=o.created_at AND o.paid_at<c.cutoff AND o."interval"<>'once'
        AND o.subscription_id IS NOT NULL THEN 1 ELSE 0 END) AS subscribed,
      MAX(CASE WHEN o.amount>0 AND o.paid_at>=o.created_at AND o.paid_at<c.cutoff AND
        (o.refunded_at IS NULL OR o.refunded_at>=c.cutoff) THEN 1 ELSE 0 END) AS retained
    FROM mature c JOIN orders o ON o.user_id=c.id AND o.created_at>=c.created_at AND o.created_at<c.cutoff GROUP BY c.id
  ), use_in_window AS (
    SELECT DISTINCT c.id FROM mature c JOIN credit_ledger l ON l.user_id=c.id
      AND l.created_at>=c.created_at AND l.created_at<c.cutoff AND l.type='consume'
  )
  SELECT c.bucket, COUNT(*) AS registered, COUNT(m.id) AS eligible, COALESCE(SUM(o.checkout),0) AS checkout,
    COALESCE(SUM(o.paid),0) AS paid,COALESCE(SUM(o.subscribed),0) AS subscribed,
    COALESCE(SUM(o.retained),0) AS retained,COUNT(u.id) AS consumed
  FROM cohort c LEFT JOIN mature m ON m.id=c.id LEFT JOIN orders_in_window o ON o.id=c.id
    LEFT JOIN use_in_window u ON u.id=c.id GROUP BY c.bucket ORDER BY c.bucket DESC`)
  const cohorts = rows.map((r) => ({
    signupDate: new Date(Number(r.bucket) * day).toISOString().slice(0, 10),
    registered: Number(r.registered),
    eligible: Number(r.eligible),
    checkout: Number(r.checkout),
    paid: Number(r.paid),
    subscribed: Number(r.subscribed),
    retained: Number(r.retained),
    consumed: Number(r.consumed),
  }))
  return { asOf: now, zone: input.zone, windowDays: input.days, cohorts }
}

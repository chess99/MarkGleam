import { message } from '../../contracts/messages.ts'
import { sql, type SQL } from 'drizzle-orm'
import { product } from '../../product.ts'
import { check } from '../../domain/model.ts'
import type { Order } from './domain/model.ts'
import { publicOrder } from './domain/view.ts'
import { decode } from '../../platform/db/repo.ts'
import type { Row } from '../../platform/db/runtime.ts'
import { likePattern, list, type SearchContext, type SearchModule } from '../../platform/db/search-types.ts'

async function rights({ repo, filter }: SearchContext) {
  const { userId, query, limit = 25, offset = 0 } = filter
  check(userId, '请指定一个账户')
  const mine = sql`WHERE user_id=${userId} AND workspace_id IN (SELECT id FROM workspaces
    WHERE owner_user_id=${userId} AND kind='personal')`
  const where = query ? sql`WHERE lower(label) LIKE ${likePattern(query)} ESCAPE '!' OR id=${query}` : sql``
  const order = sql`ORDER BY created_at DESC, id DESC, kind ASC`
  // D1 限制同一复合查询的项数，分组物化避免查询优化器重展平。一次 SQL 读取总数和分页，
  // 空页也有总数；期间的支付、撤销或积分到期不会让 total 和 items 来自两个读窗口。
  const rows = await repo.rows(sql`WITH wallet_events AS MATERIALIZED (
    SELECT id,type AS kind,reason AS label,created_at,amount,
      CAST(NULL AS BIGINT) AS ends_at,CAST(NULL AS TEXT) AS phase,CAST(NULL AS INTEGER) AS member_days
      FROM credit_ledger ${mine} AND type IN ('grant','refund','revoke','expire')
    UNION ALL SELECT id,'expire',${message('ledger.expire')},expires_at,-remaining,NULL,NULL,NULL FROM credit_batches ${mine}
      AND remaining>0 AND expires_at<=${Date.now()}
    UNION ALL SELECT id,source,name,created_at,credits,expires_at,NULL,NULL FROM memberships ${mine}
  ), order_events AS MATERIALIZED (
    SELECT id,'paid' AS kind,COALESCE(plan_name,plan_id) AS label,paid_at AS created_at,credits AS amount,
      period_end AS ends_at,CAST(NULL AS TEXT) AS phase,CAST(NULL AS INTEGER) AS member_days FROM orders ${mine}
      AND paid_at IS NOT NULL AND ("interval"<>'once' OR plan_id=${product.lifetime?.id ?? null})
    UNION ALL SELECT id,'refunded',COALESCE(plan_name,plan_id),refunded_at,NULL,period_end,NULL,NULL FROM orders ${mine}
      AND refunded_at IS NOT NULL AND ("interval"<>'once' OR plan_id=${product.lifetime?.id ?? null})
  ), trial_events AS MATERIALIZED (
    SELECT id,'invite' AS kind,name AS label,created_at,credits AS amount,invite_until AS ends_at,status AS phase,member_days
      FROM trial_invitations ${mine}
    UNION ALL SELECT id,'trial',name,accepted_at,credits,expires_at,status,member_days FROM trial_invitations ${mine}
      AND accepted_at IS NOT NULL
    UNION ALL SELECT id,'revoked',name,revoked_at,-recovered,NULL,status,member_days FROM trial_invitations ${mine}
      AND revoked_at IS NOT NULL
  ), rights AS MATERIALIZED (
    SELECT * FROM wallet_events ${where}
    UNION ALL SELECT * FROM order_events ${where}
    UNION ALL SELECT * FROM trial_events ${where}
  ), page AS (
    SELECT * FROM rights ${order} LIMIT ${limit} OFFSET ${offset}
  )
  SELECT page.*, totals.n FROM (SELECT COUNT(*) AS n FROM rights) totals LEFT JOIN page ON TRUE ${order}`)
  const items: Row[] = rows.flatMap(({ n, ...row }) => row.id == null ? [] : [decode(row)])
  return { total: Number(rows[0].n), items }
}

function orders({ repo, adminSession }: SearchContext, where?: SQL, order?: SQL) {
  const provider = sql`COALESCE(${repo.json('checkout_json', 'provider')}, CASE WHEN invoice_id IS NOT NULL AND reference LIKE 'stripe:%' THEN 'stripe' END)`
  return list('orders', sql`id,user_id,plan_id,amount,currency,status,created_at,paid_at,refunded_at,
    ${provider} AS payment_provider ${adminSession ? sql`,plan_name,credits` : sql``}`,
    ['id', 'user_id', 'plan_id', 'status', 'currency'], {
      account: 'name', where, order,
      matchExtra: pattern => sql`lower(${provider}) LIKE ${pattern} ESCAPE '!'`,
    })
}

export default {
  reports: { 'my.rights': rights, 'billing.rights': rights },
  accountFields({ adminSession }) {
    if (!product.lifetime || !adminSession) return sql``
    const id = product.lifetime.id
    return sql`, CASE
      WHEN disabled_at IS NOT NULL THEN 'disabled'
      WHEN EXISTS(SELECT 1 FROM orders WHERE user_id=users.id AND plan_id=${id} AND status='paid')
        OR EXISTS(SELECT 1 FROM memberships WHERE user_id=users.id AND plan_id=${id} AND expires_at IS NULL) THEN 'lifetime'
      WHEN EXISTS(SELECT 1 FROM memberships WHERE user_id=users.id AND plan_id=${id} AND expires_at>${Date.now()}
        AND (starts_at IS NULL OR expires_at>starts_at)) THEN 'member'
      WHEN EXISTS(SELECT 1 FROM trial_invitations WHERE user_id=users.id AND plan_id=${id} AND status='active'
        AND expires_at>${Date.now()}) THEN 'trial'
      ELSE 'free' END AS access_level`
  },
  lists: {
    'billing.orders': ctx => orders(ctx, ctx.filter.orderId ? sql`id=${ctx.filter.orderId}` : undefined),
    'billing.payments': ctx => orders(ctx, sql`status IN ('paid','refunded')`, sql`paid_at DESC, id DESC`),
    'billing.refunds': ctx => orders(ctx, sql`status='refunded'`, sql`refunded_at DESC, id DESC`),
    'billing.promotions': () => list('promotions', sql`id,plan_id,basis_points,status,starts_at,expires_at,created_at`, ['id','plan_id']),
    'billing.plans': () => list('plans', sql`id,name,price,cny_price,credits,"interval",enabled`, ['id', 'name'], { order: sql`sort_order, id` }),
  },
  history: {
    orders: { source: mine => sql`FROM orders ${mine}`, project: row => publicOrder(row as Order) },
    ledger: {
      source: (mine, now) => sql`FROM (
        SELECT id,user_id,type,amount,reason,source_id,created_at FROM credit_ledger ${mine}
        UNION ALL
        SELECT id,user_id,'expire',-remaining,${message('ledger.expire')},id,expires_at FROM credit_batches ${mine}
          AND remaining>0 AND expires_at<=${now}
      ) AS entries`,
    },
  },
} satisfies SearchModule

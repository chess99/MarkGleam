import { product } from '../../product.ts' // @only billing
import { sql, type SQL } from 'drizzle-orm'
import { publicOrder } from '../../domain/view.ts' // @only billing
import { render } from '../../domain/render.ts' // @only ai
import { check, historySize, type ConversationSummary, type DomainState, type Order, type Task } from '../../domain/model.ts'
import type { Filter, HistoryKey } from '../../domain/queries.ts'
import type { Row } from './runtime.ts'
import { decode, type Repo } from './repo.ts'

export const roleFields = sql`id,name,scopes_json,revision,created_at,COALESCE(updated_at,created_at) AS updated_at,
  CAST((SELECT COUNT(*) FROM user_roles WHERE role_id=roles.id) AS INTEGER) AS member_count`

const likePattern = (query: string) => '%' + query.toLowerCase().replace(/[!%_]/g, '!$&') + '%'

// @module showcase
type ShowcaseItem = Pick<DomainState['submissions'][number], 'id' | 'title' | 'url' | 'body' | 'cover' | 'createdAt'>
export async function showcase(repo: Repo, { query, limit = 12, offset = 0 }: Filter) {
  const where = sql`WHERE status='approved'`
  if (query) {
    const pattern = likePattern(query)
    where.append(sql` AND (lower(title) LIKE ${pattern} ESCAPE '!' OR lower(body) LIKE ${pattern} ESCAPE '!')`)
  }
  const [count] = await repo.rows(sql`SELECT COUNT(*) AS n FROM submissions ${where}`)
  const items = await repo.list<ShowcaseItem>('submissions',
    sql`${where} ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`, sql`id,title,url,body,cover,created_at`)
  return { total: Number(count.n), items }
}
// @end

// @module content
const postFields = sql`id,slug,title,category,created_at,updated_at`
const summary = sql`${postFields},substr(body,1,350) AS excerpt,(SELECT r.cover FROM post_works w
  JOIN post_revisions r ON r.post_id=w.id AND r.seq=w.published WHERE w.id=posts.id) AS cover`
function summarize(row: Row): Row {
  const text = String(row.excerpt).replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim()
  const chars = Array.from(text)
  const out: Row = { ...decode(row), excerpt: chars.slice(0, 135).join('') + (chars.length > 135 ? '…' : '') }
  if (out.cover == null) delete out.cover
  return out
}

export async function article(repo: Repo, slug: string) {
  const [post] = await repo.rows(sql`SELECT ${postFields},body,(SELECT r.cover FROM post_works w
    JOIN post_revisions r ON r.post_id=w.id AND r.seq=w.published WHERE w.id=posts.id) AS cover FROM posts WHERE slug=${slug}`)
  if (!post) return
  const same = post.category == null ? sql`category IS NULL` : sql`category=${post.category}`
  const related = await repo.rows(sql`SELECT ${summary} FROM posts WHERE ${same} AND id<>${post.id}
    ORDER BY updated_at DESC,id DESC LIMIT 3`)
  return { ...decode(post), related: related.map(summarize) }
}
// @end

// @module ai
// 先分页会话，再按首轮时间和编号取标题。相同毫秒的轮次也有确定的顺序。
export async function conversationPage(repo: Repo, workspace: string, user: string, filter: Filter) {
  const { id, limit = historySize, offset = 0 } = filter
  const mine = sql`workspace_id=${workspace} AND user_id=${user}`
  if (id) {
    const from = sql`FROM tasks WHERE ${mine} AND conversation_id=${id}`
    const [row] = await repo.rows(sql`SELECT prompt AS title, (SELECT COUNT(*) ${from}) AS n
      ${from} ORDER BY created_at, id LIMIT 1`)
    check(row, '对话不存在', 404)
    const turns = await repo.list<Task>('tasks', sql`WHERE ${mine} AND conversation_id=${id}
      ORDER BY created_at DESC,id DESC LIMIT ${limit} OFFSET ${offset}`, taskFields)
    return { id, title: row.title, total: Number(row.n), turns: turns.reverse().map(render) }
  }
  const source = sql`FROM tasks WHERE ${mine} AND conversation_id IS NOT NULL`
  const [count] = await repo.rows(sql`SELECT COUNT(DISTINCT conversation_id) AS n ${source}`)
  return { total: Number(count.n), items: await conversationRows(repo, workspace, user, limit, offset) }
}

export async function conversationRows(repo: Repo, workspace: string, user: string, limit: number, offset = 0) {
  const mine = sql`workspace_id=${workspace} AND user_id=${user}`
  const source = sql`FROM tasks WHERE ${mine} AND conversation_id IS NOT NULL`
  const rows = await repo.rows(sql`SELECT c.*, (SELECT prompt FROM tasks WHERE ${mine}
      AND conversation_id=c.id AND created_at=c.created_at ORDER BY id LIMIT 1) AS title
    FROM (SELECT conversation_id AS id, COUNT(*) AS turn_count, MIN(created_at) AS created_at,
      MAX(created_at) AS updated_at ${source} GROUP BY conversation_id
      ORDER BY updated_at DESC, conversation_id DESC LIMIT ${limit} OFFSET ${offset}) c
    ORDER BY c.updated_at DESC, c.id DESC`)
  return rows.map((row): ConversationSummary => ({
    id: String(row.id), title: String(row.title), turnCount: Number(row.turn_count),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  }))
}
// @end

type Definition = readonly [string, SQL, readonly string[]]
export async function search(repo: Repo, name: string, filter: Filter, adminSession = false, workspace?: string) {
  const { userId, status, query, roleId, limit = 25, offset = 0 } = filter
  const where: SQL[] = []
  if (workspace) where.push(sql`workspace_id=${workspace}`)
  // @module billing
  if (name === 'my.rights' || name === 'billing.rights') {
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
      UNION ALL SELECT id,'expire','积分到期',expires_at,-remaining,NULL,NULL,NULL FROM credit_batches ${mine}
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
  const suffix = sql`substr(code, length(code)-5)`
  if (name === 'redeem.list' && filter.campaignId) where.push(sql`campaign_id=${filter.campaignId}`)
  if (name === 'redeem.codeClaims') {
    check(filter.code, '请指定兑换码')
    where.push(sql`code=${filter.code.toUpperCase()}`)
  }
  if (name === 'redeem.campaignClaims') {
    check(filter.campaignId, '请指定兑换活动')
    where.push(sql`code IN (SELECT code FROM redeem_codes WHERE campaign_id=${filter.campaignId})`)
  }
  // @end
  const provider = sql`COALESCE(${repo.json('checkout_json', 'provider')}, CASE WHEN invoice_id IS NOT NULL AND reference LIKE 'stripe:%' THEN 'stripe' END)` // @only billing
  const separator = repo.pg ? sql`strpos(email,'@')` : sql`instr(email,'@')`
  const mask = sql`CASE WHEN ${separator}>2 THEN substr(email,1,1) ELSE '' END || '***' ||
    CASE WHEN ${separator}>0 THEN substr(email,${separator}) ELSE '' END`
  let accessFields = sql``
  // @module billing
  if (product.lifetime && adminSession && name === 'admin.accounts') {
    const id = product.lifetime.id
    accessFields = sql`, CASE
      WHEN disabled_at IS NOT NULL THEN 'disabled'
      WHEN EXISTS(SELECT 1 FROM orders WHERE user_id=users.id AND plan_id=${id} AND status='paid') THEN 'lifetime'
      WHEN EXISTS(SELECT 1 FROM memberships WHERE user_id=users.id AND plan_id=${id} AND expires_at>${Date.now()}
        AND (starts_at IS NULL OR expires_at>starts_at)) THEN 'member'
      WHEN EXISTS(SELECT 1 FROM trial_invitations WHERE user_id=users.id AND plan_id=${id} AND status='active'
        AND expires_at>${Date.now()}) THEN 'trial'
      ELSE 'free' END AS access_level`
  }
  // @end
  const member = roleId ? sql`, EXISTS(SELECT 1 FROM user_roles WHERE user_id=users.id AND role_id=${roleId}) AS member` : sql``
  // @module billing
  const orders: Definition = ['orders', sql`id,user_id,plan_id,amount,currency,status,created_at,paid_at,refunded_at,
    ${provider} AS payment_provider ${adminSession ? sql`,plan_name,credits` : sql``}`,
    ['id', 'user_id', 'plan_id', 'status', 'currency']]
  // @end
  const timeline: Definition = ['timeline_events', sql`id,user_id,body,context_json,created_at`, ['id', 'body']]
  const definitions: Record<string, Definition> = {
    'admin.users': ['users', sql`id,name,${mask} AS masked_email,role,verified,created_at`, ['id', 'name']],
    'admin.accounts': ['users', sql`id,name,email,${mask} AS masked_email,role,verified,disabled_at,created_at ${member} ${accessFields}`,
      ['id', 'name', 'email']],
    'admin.roles': ['roles', roleFields, ['id', 'name', 'scopes_json']],
    'admin.timeline': timeline,
    'admin.activity': timeline,
    'ticket.list': ['tickets', sql`id,user_id,subject,status,created_at`, ['id', 'user_id', 'subject']], // @only support
    // @module ai
    'ai.tasks': ['tasks', sql`id,user_id,kind,status,cost,created_at,finished_at,progress,provider`,
      ['id', 'user_id', 'kind', 'status', 'provider']],
    // @end
    // @module billing
    'billing.orders': orders, 'billing.payments': orders, 'billing.refunds': orders,
    'billing.promotions': ['promotions', sql`id,plan_id,basis_points,status,starts_at,expires_at,created_at`, ['id','plan_id']],
    'billing.plans': ['plans', sql`id,name,price,cny_price,credits,"interval",enabled`, ['id', 'name']],
    // @end
    'post.list': ['posts', summary, ['slug', 'title', 'body', 'category']], // @only content
    // @module showcase
    'submission.list': ['submissions', sql`id,user_id,order_id,title,body,url,status,review_note,review_version,cover,created_at`,
      ['id', 'user_id', 'title', 'url', 'body']],
    // @end
    // @module affiliate
    'affiliate.applications': ['affiliate_partners', sql`id,user_id,reason,status,note,reviewed_at,reviewer_id,created_at,
      CAST((SELECT COUNT(*) FROM affiliate_sources s JOIN affiliate_channels c ON c.id=s.channel_id
        WHERE c.user_id=affiliate_partners.user_id) AS INTEGER) AS signups,
      CAST((SELECT COUNT(*) FROM affiliate_sources s JOIN affiliate_channels c ON c.id=s.channel_id
        WHERE c.user_id=affiliate_partners.user_id AND EXISTS(SELECT 1 FROM orders o WHERE o.user_id=s.user_id AND o.paid_at IS NOT NULL)) AS INTEGER) AS buyers`, ['id','user_id','reason']],
    // @end
    'affiliate.withdrawals': ['withdrawals', sql`id,user_id,amount,account,status,created_at,(SELECT reference FROM affiliate_payments WHERE id=withdrawals.id) AS transfer_reference`, ['id', 'user_id', 'account']], // @only affiliate
    // @module billing
    'redeem.list': ['redeem_codes', sql`code,amount,limit_count AS "limit",used_count AS used,expires_at,plan_id,plan_name,member_days,campaign_id,credit_days,disabled_at`,
      ['code', 'plan_id', 'plan_name']],
    'redeem.campaigns': ['redeem_campaigns', sql`id,name,status,policy,created_at,
      CAST((SELECT COUNT(*) FROM redeem_codes c WHERE c.campaign_id=redeem_campaigns.id) AS INTEGER) AS code_count,
      CAST((SELECT COALESCE(SUM(used_count), 0) FROM redeem_codes c WHERE c.campaign_id=redeem_campaigns.id) AS INTEGER) AS claim_count`, ['id', 'name']],
    'redeem.codeClaims': ['redeem_claims', sql`user_id,claimed_at,
      CASE WHEN rights_json IS NULL THEN 'historical' WHEN ${repo.json('rights_json','revokedAt')} IS NULL THEN 'active'
        ELSE 'revoked' END AS status`, ['user_id']],
    'redeem.campaignClaims': ['redeem_claims', sql`user_id,claimed_at,${suffix} AS code_suffix`, ['user_id']],
    // @end
    // @module agents
    'approval.list': ['approvals', sql`id,user_id,agent_id,operation,input_json,quote_json,status,created_at,decided_at,
      (SELECT name FROM agent_tokens WHERE id=approvals.agent_id) AS agent_name`, ['id', 'agent_id', 'operation']],
    // @end
    'audit.list': ['audit_logs', sql`id,user_id,agent_id,operation,status,target_id,duration_ms,role_change_json,created_at`, ['id', 'operation', 'user_id', 'agent_id']],
    'delivery.list': ['outbox_deliveries', sql`id,operation,channel,status,attempts,next_at,last_error,created_at`,
      ['id', 'operation', 'channel']],
    'agent.list': ['agent_tokens', sql`id,user_id,name,scopes_json,created_at,expires_at,revoked_at,credential_version,service_account_id,key_prefix,last_used_at`, ['id', 'user_id', 'name']], // @only agents
  }
  const [table, fields, match] = definitions[name]
  if (name === 'post.list' && filter.category) where.push(sql`category=${filter.category}`) // @only content
  const user = table === 'users'
  if (userId) where.push(sql`${sql.identifier(user ? 'id' : 'user_id')}=${userId}`)
  if (roleId) where.push(sql`role='user'`)
  if (status) {
    if (user) where.push(status === 'disabled' ? sql`disabled_at IS NOT NULL` :
      sql`verified=${repo.pg ? status === 'verified' : Number(status === 'verified')}`)
    // @module agents
    else if (table === 'agent_tokens') where.push(status === 'revoked' ? sql`revoked_at IS NOT NULL` :
      sql`revoked_at IS NULL AND expires_at ${status === 'active' ? sql`>` : sql`<=`} ${Date.now()}`)
    // @end
    else where.push(sql`status=${status}`)
  }
  // @module billing
  if (name === 'billing.orders' && filter.orderId) where.push(sql`id=${filter.orderId}`)
  if (name === 'billing.payments') where.push(sql`status IN ('paid','refunded')`)
  if (name === 'billing.refunds') where.push(sql`status='refunded'`)
  // @end
  // 只有管理员网页会话附带账户信息。被委托操作与已有令牌仍使用原字段集。
  const withEmail = adminSession && ['tickets', 'submissions', 'withdrawals', 'agent_tokens', 'audit_logs'].includes(table)
  const withName = adminSession && ['tasks', 'orders', 'timeline_events'].includes(table)
  const owner = sql`users.id=${sql.identifier(table)}.user_id`
  const account = withEmail ? sql`,(SELECT email FROM users WHERE ${owner}) AS email` :
    withName ? sql`,(SELECT name FROM users WHERE ${owner}) AS user_name` : sql``
  if (query) {
    const pattern = likePattern(query)
    const matches = match.map(k => sql`lower(${sql.identifier(k)}) LIKE ${pattern} ESCAPE '!'`)
    if (table === 'timeline_events') {
      matches.push(sql`lower(${repo.json('context_json', 'kind')}) LIKE ${pattern} ESCAPE '!'`)
      if(adminSession) matches.push(sql`${repo.json('context_json','resourceId')}=${query}`)
    }
    if (name === 'admin.users') matches.push(sql`lower(email)=${query.toLowerCase()}`)
    if (name === 'redeem.campaignClaims') matches.push(sql`lower(${suffix}) LIKE ${pattern} ESCAPE '!'`) // @only billing
    if (table === 'orders') matches.push(sql`lower(${provider}) LIKE ${pattern} ESCAPE '!'`) // @only billing
    if (withEmail) matches.push(sql`EXISTS(SELECT 1 FROM users WHERE ${owner} AND lower(email) LIKE ${pattern} ESCAPE '!')`)
    // @module support
    if (table === 'tickets') matches.push(sql`EXISTS(SELECT 1 FROM ticket_messages WHERE ticket_id=tickets.id
      AND lower(body) LIKE ${pattern} ESCAPE '!')`)
    // @end
    // @module agents
    if (table === 'approvals') matches.push(sql`EXISTS(SELECT 1 FROM agent_tokens WHERE id=approvals.agent_id
      AND lower(name) LIKE ${pattern} ESCAPE '!')`)
    // @end
    where.push(sql`(${sql.join(matches, sql` OR `)})`)
  }
  const from = sql`FROM ${sql.identifier(table)} ${where.length ? sql`WHERE ${sql.join(where, sql` AND `)}` : sql``}`
  const sort: Record<string, SQL> = {
    // @module billing
    'billing.payments': sql`paid_at DESC, id DESC`, 'billing.refunds': sql`refunded_at DESC, id DESC`,
    'billing.plans': sql`sort_order, id`, 'redeem.list': sql`expires_at DESC, code DESC`,
    'redeem.codeClaims': sql`claimed_at DESC, user_id DESC`,
    'redeem.campaignClaims': sql`claimed_at DESC, code DESC, user_id DESC`,
    // @end
    'post.list': sql`updated_at DESC, id DESC`, // @only content
  }
  const order = sort[name] ?? sql`${roleId ? sql`member DESC,` : sql``} created_at DESC, id DESC`
  const [count] = await repo.rows(sql`SELECT COUNT(*) AS n ${from}`)
  const rows = await repo.rows(sql`SELECT ${fields} ${account} ${from} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`)
  const total = Number(count.n)
  // @module content
  if (name === 'post.list') {
    const categories = await repo.rows(sql`SELECT DISTINCT category FROM posts WHERE category IS NOT NULL AND category<>'' ORDER BY category`)
    return { total, items: rows.map(summarize), categories: categories.map(r => String(r.category)) }
  }
  // @end
  const items = rows.map(decode)
  if (table==='timeline_events' && !adminSession) for (const row of items) {
    // Delegated timeline reads may inspect the event class, not discover other-resource identifiers.
    if (row.context) row.context = {kind:(row.context as {kind:string}).kind}
  }
  if (table === 'tickets') await ticketMessages(repo, items) // @only support
  return { total, items }
}

// @module support
async function ticketMessages(repo: Repo, items: Row[], preview = false) {
  if (!items.length) return
  const tickets = new Map(items.map(t => [t.id, t]))
  for (const item of items) item.messages = []
  const ids = sql.join(items.map(t => sql`${t.id}`), sql`, `)
  const messages = await repo.rows(preview ? sql`SELECT * FROM (
    SELECT ticket_id,user_id,body,created_at,ROW_NUMBER() OVER (PARTITION BY ticket_id ORDER BY created_at DESC,id DESC) AS pos
    FROM ticket_messages WHERE ticket_id IN (${ids})
  ) AS recent WHERE pos<=4 ORDER BY pos DESC` : sql`SELECT ticket_id,user_id,body,created_at FROM ticket_messages
    WHERE ticket_id IN (${ids}) ORDER BY created_at,id`)
  for (const { ticket_id, pos, ...message } of messages) {
    const ticket = tickets.get(ticket_id)!
    if (Number(pos) === 4) ticket.hasEarlier = true
    else (ticket.messages as Row[]).push(decode(message))
  }
}
// @end

type History = Pick<DomainState, Exclude<HistoryKey, 'notifications'>> & { notifications: DomainState['outbox'] }
const tables = {
  orders: 'orders', ledger: 'credit_ledger', // @only billing
  tasks: 'tasks', // @only ai
  tickets: 'tickets', // @only support
  notifications: 'inbox_messages', timeline: 'timeline_events',
  withdrawals: 'withdrawals', // @only affiliate
  submissions: 'submissions', // @only showcase
}
export const taskFields = sql`id,user_id,kind,status,cost,prompt,style,output,error,progress,provider,chat_model,conversation_id,created_at,finished_at` // @only ai

// 首屏和后续页使用相同的归属条件和稳定排序。未落账的到期流水也参与计数和分页。
export function historySource(key: HistoryKey, workspace: string, now: number) {
  const mine = sql`WHERE workspace_id=${workspace}`
  // @module billing
  if (key === 'ledger') return sql`FROM (
    SELECT id,user_id,type,amount,reason,source_id,created_at FROM credit_ledger ${mine}
    UNION ALL
    SELECT id,user_id,'expire',-remaining,'积分到期',id,expires_at FROM credit_batches ${mine}
      AND remaining>0 AND expires_at<=${now}
  ) AS entries`
  // @end
  const source = sql`FROM ${sql.identifier(tables[key])} ${mine}`
  if (key === 'tasks') source.append(sql` AND conversation_id IS NULL`) // @only ai
  return source
}

export async function historyRows<K extends HistoryKey>(repo: Repo, key: K, source: SQL, limit: number, offset = 0, preview = false) {
  let fields = sql`*`
  if (key === 'tasks') fields = taskFields // @only ai
  const rows = await repo.rows(sql`SELECT ${fields} ${source} ORDER BY created_at DESC,id DESC LIMIT ${limit} OFFSET ${offset}`)
  const items = rows.map(decode)
  if (key === 'tickets') await ticketMessages(repo, items, preview) // @only support
  return items as History[K]
}

export async function historyPage(repo: Repo, key: HistoryKey, workspace: string, now: number, filter: Filter) {
  const source = historySource(key, workspace, now)
  if (key === 'tickets' && filter.id) source.append(sql` AND id=${filter.id}`) // @only support
  const [count] = await repo.rows(sql`SELECT COUNT(*) AS n ${source}`)
  const rows = await historyRows(repo, key, source, filter.limit ?? historySize, filter.offset)
  let items: unknown[] = rows
  if (key === 'orders') items = (rows as Order[]).map(publicOrder) // @only billing
  if (key === 'tasks') items = (rows as Task[]).map(render) // @only ai
  return { total: Number(count.n), items }
}

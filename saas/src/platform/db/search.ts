import { sql, type SQL } from 'drizzle-orm'
import { check, historySize, type DomainState } from '../../domain/model.ts'
import type { Filter, HistoryKey } from '../../domain/query.ts'
import { enabled } from '../../product.ts'
import { decode, decodeRow, type Repo } from './repo.ts'
import { moduleStores } from '../modules.ts'
import { operationOwners } from '../../contracts/modules.ts'
import { likePattern, list, type SearchContext, type SearchModule } from './search-types.ts'

const roleFields = sql`id,name,scopes_json,revision,created_at,COALESCE(updated_at,created_at) AS updated_at,
  CAST((SELECT COUNT(*) FROM user_roles WHERE role_id=roles.id) AS INTEGER) AS member_count`

function users({ repo, filter }: SearchContext, accounts: boolean, extra = sql``) {
  const separator = repo.pg ? sql`strpos(email,'@')` : sql`instr(email,'@')`
  const mask = sql`CASE WHEN ${separator}>2 THEN substr(email,1,1) ELSE '' END || '***' ||
    CASE WHEN ${separator}>0 THEN substr(email,${separator}) ELSE '' END`
  const member = filter.roleId ? sql`, EXISTS(SELECT 1 FROM user_roles WHERE user_id=users.id AND role_id=${filter.roleId}) AS member` : sql``
  const fields = accounts ? sql`id,name,email,${mask} AS masked_email,role,verified,disabled_at,created_at ${member} ${extra}` :
    sql`id,name,${mask} AS masked_email,role,verified,created_at`
  return list('users', fields, accounts ? ['id', 'name', 'email'] : ['id', 'name'], {
    status: status => status === 'disabled' ? sql`disabled_at IS NOT NULL` :
      sql`verified=${repo.pg ? status === 'verified' : Number(status === 'verified')}`,
    matchExtra: accounts ? undefined : () => sql`lower(email)=${filter.query!.toLowerCase()}`,
  })
}

function timeline({ repo, filter, adminSession }: SearchContext) {
  return list('timeline_events', sql`id,user_id,body,context_json,created_at`, ['id', 'body'], {
    account: 'name',
    matchExtra: pattern => sql`lower(${repo.json('context_json', 'kind')}) LIKE ${pattern} ESCAPE '!'
      ${adminSession ? sql`OR ${repo.json('context_json','resourceId')}=${filter.query}` : sql``}`,
    decode(row) {
      const item = decode(row)
      if (!adminSession && item.context) item.context = { kind: (item.context as {kind: string}).kind }
      return item
    },
  })
}

const core: SearchModule = {
  lists: {
    'admin.users': ctx => users(ctx, false),
    'admin.accounts': ctx => {
      if (!ctx.adminSession) return users(ctx, true)
      const fields = moduleStores.flatMap(({name, search}) =>
        enabled(name) && search?.accountFields ? [search.accountFields(ctx)] : [])
      return users(ctx, true, sql.join(fields, sql` `))
    },
    'admin.roles': () => list('roles', roleFields, ['id', 'name', 'scopes_json']),
    'admin.timeline': timeline,
    'admin.activity': timeline,
    'audit.list': () => list('audit_logs', sql`id,user_id,agent_id,operation,status,target_id,duration_ms,role_change_json,created_at`,
      ['id', 'operation', 'user_id', 'agent_id'], { account: 'email' }),
    'delivery.list': () => list('outbox_deliveries', sql`id,operation,channel,status,attempts,next_at,last_error,created_at`,
      ['id', 'operation', 'channel']),
  },
  history: {
    notifications: { source: mine => sql`FROM inbox_messages ${mine}` },
    timeline: { source: mine => sql`FROM timeline_events ${mine}` },
  },
}

// 操作归属由契约给出，检索实现和事务写入从同一个模块入口获取。
function required(type: 'history' | 'lists', name: string) {
  const owner = operationOwners.get(type === 'history' ? 'my.' + name : name)
  const entry = owner ? moduleStores.find(store => store.name === owner && enabled(owner))?.search : core
  check(entry, '操作不存在', 404)
  return entry
}

export async function search(repo: Repo, name: string, filter: Filter, adminSession = false, workspace?: string) {
  const ctx = { repo, filter, adminSession }
  const mod = required('lists', name)
  const report = mod.reports?.[name]
  if (report) return report(ctx)
  const spec = mod.lists?.[name](ctx)
  check(spec, '操作不存在', 404)
  const { userId, status, query, roleId, limit = 25, offset = 0 } = filter
  const where: SQL[] = []
  if (workspace) where.push(sql`workspace_id=${workspace}`)
  if (spec.where) where.push(spec.where)
  if (userId) where.push(sql`${sql.identifier(spec.table === 'users' ? 'id' : 'user_id')}=${userId}`)
  if (roleId) where.push(sql`role='user'`)
  if (status) where.push(spec.status?.(status) ?? sql`status=${status}`)

  // 委托查询不附带额外身份信息，邮箱匹配也受相同限制。
  const table = sql.identifier(spec.table)
  const owner = sql`users.id=${table}.user_id`
  const account = adminSession && spec.account
  const accountFields = account === 'email' ? sql`,(SELECT email FROM users WHERE ${owner}) AS email` :
    account === 'name' ? sql`,(SELECT name FROM users WHERE ${owner}) AS user_name` : sql``
  if (query) {
    const pattern = likePattern(query)
    const matches = spec.match.map(k => sql`lower(${sql.identifier(k)}) LIKE ${pattern} ESCAPE '!'`)
    if (spec.matchExtra) matches.push(spec.matchExtra(pattern))
    if (account === 'email') matches.push(sql`EXISTS(SELECT 1 FROM users WHERE ${owner} AND lower(email) LIKE ${pattern} ESCAPE '!')`)
    where.push(sql`(${sql.join(matches, sql` OR `)})`)
  }
  const from = sql`FROM ${table} ${where.length ? sql`WHERE ${sql.join(where, sql` AND `)}` : sql``}`
  const order = spec.order ?? sql`${roleId ? sql`member DESC,` : sql``} created_at DESC, id DESC`
  const [count] = await repo.rows(sql`SELECT COUNT(*) AS n ${from}`)
  const rows = await repo.rows(sql`SELECT ${spec.fields} ${accountFields} ${from} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`)
  const items = rows.map(spec.decode ?? (row => decodeRow(row, spec.table)))
  await spec.hydrate?.(repo, items)
  return { total: Number(count.n), items, ...(spec.categories && { categories: await spec.categories(repo) }) }
}

export type History = Pick<DomainState, Exclude<HistoryKey, 'notifications'>> & { notifications: DomainState['outbox'] }
function history(key: HistoryKey) {
  const definition = required('history', key).history?.[key]
  check(definition, '操作不存在', 404)
  return definition
}

export function historySource(key: HistoryKey, workspace: string, now: number) {
  return history(key).source(sql`WHERE workspace_id=${workspace}`, now)
}

export async function historyRows<K extends HistoryKey>(repo: Repo, key: K, source: SQL, limit: number, offset = 0, preview = false) {
  const spec = history(key)
  const fields = spec.fields ?? sql`*`
  const rows = await repo.rows(sql`SELECT ${fields} ${source} ORDER BY created_at DESC,id DESC LIMIT ${limit} OFFSET ${offset}`)
  const items = rows.map(decode)
  await spec.hydrate?.(repo, items, preview)
  return items as History[K]
}

export async function historyPage(repo: Repo, key: HistoryKey, workspace: string, now: number, filter: Filter) {
  const spec = history(key)
  const source = historySource(key, workspace, now)
  const extra = spec.filter?.(filter)
  if (extra) source.append(sql` AND ${extra}`)
  const [count] = await repo.rows(sql`SELECT COUNT(*) AS n ${source}`)
  const rows = await historyRows(repo, key, source, filter.limit ?? historySize, filter.offset)
  return { total: Number(count.n), items: spec.project ? rows.map(spec.project) : rows }
}

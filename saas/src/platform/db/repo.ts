import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { sql, type SQL } from 'drizzle-orm'
import * as schema from './schema.sqlite.ts'
import { HttpError } from '../storage.ts'
import { BatchConflict, sqliteQuery, type Reader, type RelationalDb, type Row, type Write } from './runtime.ts'

export type Table = string
const layouts = new Map(Object.entries(schema).map(([key, value]) => {
  const { name, columns, primaryKeys } = getTableConfig(value)
  const pk = (primaryKeys[0]?.columns ?? columns.filter(c => c.primary)).map(c => c.name)
  if (!pk.length) throw new Error('表缺少主键 ' + name)
  const types = new Map(columns.map(c => [c.name, c.dataType]))
  return [key, { name, columns, pk, types }]
}))

const bySqlName = new Map([...layouts.values()].map(layout => [layout.name, layout]))

function layout(key: Table) {
  const result = layouts.get(key)
  if (!result) throw new Error('未注册的数据表 ' + key)
  return result
}
export const table = (key: Table) => sql.identifier(layout(key).name)
export const columns = (key: Table) => layout(key).columns
export const primaryKey = (key: Table) => layout(key).pk
export const names = (fields: string[]) => sql.join(fields.map(k => sql.identifier(k)), sql`, `)
export function insert(key: Table, row: Row) {
  const fields = Object.keys(row)
  return sql`INSERT INTO ${table(key)} (${names(fields)}) VALUES (${sql.join(fields.map(k => sql`${row[k]}`), sql`, `)})`
}

// 表查询按 Drizzle 元数据解码。聚合和联表中的计算列由查询自行投影。
export function decodeRow(row: Row, source: string) {
  const meta = layouts.get(source) ?? bySqlName.get(source)
  return project(row, meta?.types)
}

export function decode(row: Row) { return project(row) }

function project(row: Row, types?: ReadonlyMap<string, string>) {
  const result: Row = {}
  for (const [field, value] of Object.entries(row)) {
    if (value == null || field === 'workspace_id') continue
    const key = field.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
    const type = types?.get(field)
    if (type === 'boolean') result[key] = Boolean(value)
    else if (type === 'number' && typeof value === 'string' && /^-?\d+$/.test(value)) {
      const n = Number(value)
      if (!Number.isSafeInteger(n)) throw Error('数据库整数超过安全范围 ' + field)
      result[key] = n
    }
    else if (key.endsWith('Json')) result[key.slice(0, -4)] = JSON.parse(String(value))
    else if (!type && ['enabled', 'read', 'verified', 'refunded', 'member'].includes(key)) result[key] = Boolean(value)
    else result[key] = /(_at|period_start|period_end|invite_until|until_ms)$/.test(field) ? (typeof value === 'string' && !/^-?\d+$/.test(value) ? Date.parse(value) : Number(value)) : value
  }
  return result
}

function encode(key: Table, data: Row) {
  const row: Row = {}
  for (const { name, default: fallback } of columns(key)) {
    // 新工作区使用数据库默认值，后续仅由批首的版本校验递增。
    if (key === 'workspaces' && name === 'version') continue
    const field = name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
    const json = field.endsWith('Json')
    const value = data[json ? field.slice(0, -4) : field]
    if (value === undefined && (field === 'workspaceId' || fallback !== undefined)) continue
    row[name] = value === undefined ? null : json ? JSON.stringify(value) : value
  }
  return row
}

type Source = () => readonly object[] | undefined
type Context = { space: (userId:string) => Promise<string>; provision?: string; seeding?: boolean }

type WritePolicy = {
  parent?: boolean
  prepareInsert?(row: Row, read: Reader, seeding: boolean): Promise<void>
  onConflict?: SQL
  update?(change: {
    before: Readonly<Row>; after: Readonly<Row>; now: number
    assignments: Map<string, SQL>; where: SQL
  }): void
}

// 只有显式声明 replace 的完整集合允许删除。查询结果、追加流水和局部子表默认为非破坏性。
export class UnitOfWork {
  private changes: ((repo: Repo, context: Context) => Promise<void>)[] = []
  private inserts: Write[] = []
  private updates: Write[] = []
  private deletes: Write[] = []
  private parents: Write[] = []
  private policies = new Map<Table, WritePolicy>()

  registerWrites(key: keyof typeof schema, policy: WritePolicy) {
    layout(key)
    if (this.policies.has(key)) throw new Error('重复注册表写入策略 ' + key)
    this.policies.set(key, policy)
  }

  append(key: Table, source: Source) {
    const loaded = new Set(source())
    this.changes.push(async (repo, context) => {
      for (const item of source() ?? []) {
        if (!loaded.has(item)) await this.create(key, encode(key, item as Row), repo.rows, context)
      }
    })
  }

  save(key: Table, source: Source, mode: 'merge' | 'replace' = 'merge') {
    const pk = primaryKey(key)
    const identity = (row: Row) => JSON.stringify(pk.map(k => row[k]))
    const loaded = new Map<string,Row>()
    for (const item of source() ?? []) {
      const row = encode(key, item as Row)
      loaded.set(identity(row), row)
    }
    this.changes.push(async (repo, context) => {
      for (const item of source() ?? []) {
        const row = encode(key, item as Row)
        const id = identity(row)
        const prior = loaded.get(id)
        if (prior) {
          loaded.delete(id)
          this.update(key, pk, prior, row)
          continue
        }
        if (key === 'users' && row.id === context.provision) continue
        await this.create(key, row, repo.rows, context)
      }
      if (mode === 'replace') for (const row of loaded.values())
        this.deletes.unshift({ query: sql`DELETE FROM ${table(key)} WHERE ${whereKey(pk, row)}`, expected: 1 })
    })
  }

  private async create(key: Table, row: Row, read: Reader, context: Context) {
    const policy = this.policies.get(key)
    if (policy?.prepareInsert) await policy.prepareInsert(row, read, !!context.seeding)
    if (row.workspace_id === undefined && columns(key).some(c => c.name === 'workspace_id'))
      row.workspace_id = row.user_id && row.user_id !== 'system' ? await context.space(String(row.user_id)) : null
    const query = insert(key, row)
    if (policy?.onConflict) query.append(policy.onConflict)
    const parent = policy?.parent || ['users','workspaces','workspaceMembers'].includes(key)
    const target = parent ? this.parents : this.inserts
    target.push({query, expected:1})
  }

  private update(key: Table, pk: string[], row: Row, after: Row) {
    const assignments = new Map<string, SQL>()
    for (const field of Object.keys(row)) {
      if (row[field] !== after[field]) assignments.set(field, sql`${sql.identifier(field)} = ${after[field]}`)
    }
    if (!assignments.size) return
    const where = whereKey(pk, row), now = Date.now()
    if ('status' in row) where.append(sql` AND status = ${row.status}`)
    if (key === 'identityAccounts' && assignments.has('password')) where.append(sql` AND password = ${row.password}`)
    if (key === 'roles') where.append(sql` AND revision = ${row.revision}`)
    this.policies.get(key)?.update?.({ before: row, after, now, assignments, where })

    const set = [...assignments.values()]
    if (key === 'users') set.push(sql`updated_at = ${now}`)
    this.updates.push({ query: sql`UPDATE ${table(key)} SET ${sql.join(set, sql`, `)} WHERE ${where}`, expected: 1 })
  }

  async flush(repo:Repo, context:Context) {
    for (const change of this.changes) await change(repo, context)
    repo.writes.push(...this.deletes, ...this.parents, ...this.updates, ...this.inserts)
  }
}

function whereKey(pk: string[], row: Row) {
  return sql.join(pk.map(k => sql`${sql.identifier(k)} = ${row[k]}`), sql` AND `)
}

export class Repo {
  rows: Reader
  pg: boolean
  writes: Write[] = []
  window?: D1Window
  constructor(rows: Reader, pg: boolean, window?: D1Window) {
    this.rows = rows
    this.pg = pg
    this.window = window
  }
  async list<T>(key: Table, tail: SQL, fields = sql`*`): Promise<T[]> {
    const rows = await this.rows(sql`SELECT ${fields} FROM ${table(key)} ${tail}`)
    return rows.map(r => decodeRow(r, key) as T)
  }
  json(column: string, field: string) {
    // 表达式索引要求路径为常量。动态字段仍按参数绑定。
    if (column === 'commission_json' && field === 'userId')
      return this.pg ? sql`(commission_json::jsonb ->> 'userId')` : sql`json_extract(commission_json, '$.userId')`
    return this.pg ? sql`(${sql.identifier(column)}::jsonb ->> ${field}::text)` :
      sql`json_extract(${sql.identifier(column)}, ${'$.' + field})`
  }
}

class Conflict extends Error {}

export type Scope = { global: true; aggregate?: boolean } | { workspaces: readonly string[]; queueKey?: string }
type D1 = Extract<RelationalDb, { kind: 'd1' }>
class D1Window {
  private versions = new Map<string, number>()
  private predicates: SQL[] = []
  private stamp?: number
  private revision?: number
  private aggregate = false
  private rows: Reader
  constructor(rows: Reader) { this.rows = rows }

  async global(aggregate = false) {
    if (this.stamp === undefined) {
      const [row] = await this.rows(sql`SELECT updated_at, workspace_revision FROM tenon_meta WHERE id=1`)
      this.stamp = Number(row.updated_at)
      this.revision = Number(row.workspace_revision)
    }
    if (aggregate && !this.aggregate) {
      this.guard(sql`(SELECT workspace_revision FROM tenon_meta WHERE id=1) = ${this.revision}`)
      this.aggregate = true
    }
  }
  observe(id: string, version: number) {
    if (this.versions.has(id) && this.versions.get(id) !== version) throw new Conflict()
    this.versions.set(id, version)
  }
  guard(condition: SQL) { this.predicates.push(condition) }

  async start(scope: Scope) {
    if ('global' in scope) return this.global(scope.aggregate)
    const ids = [...new Set(scope.workspaces)]
    if (!ids.length) return
    const rows = await this.rows(sql`SELECT id,version FROM workspaces WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`)
    if (rows.length !== ids.length) throw new HttpError(409, '工作区不存在')
    for (const row of rows) this.observe(String(row.id), Number(row.version))
  }
  async validate() {
    const checks = [...this.predicates]
    if (this.stamp !== undefined) checks.push(sql`(SELECT updated_at FROM tenon_meta WHERE id=1) = ${this.stamp}`)
    // 权限组可能包含大量成员，用一个参数传递版本集，避免超过单条语句的绑定上限。
    if (this.versions.size > 1) {
      const pairs = JSON.stringify([...this.versions])
      checks.push(sql`NOT EXISTS (SELECT 1 FROM json_each(${pairs}) v LEFT JOIN workspaces w
        ON w.id=json_extract(v.value,'$[0]') WHERE w.version IS NOT json_extract(v.value,'$[1]'))`)
    } else for (const [id, version] of this.versions)
      checks.push(sql`EXISTS (SELECT 1 FROM workspaces WHERE id=${id} AND version=${version})`)
    if (checks.length && !(await this.rows(sql`SELECT 1 WHERE ${sql.join(checks, sql` AND `)}`)).length)
      throw new Conflict()
  }
  locks() {
    const writes: Write[] = []
    const conditions = this.predicates.length ? sql` AND ${sql.join(this.predicates, sql` AND `)}` : sql``
    if (this.stamp !== undefined) {
      const next = Math.max(Date.now(), this.stamp + 1)
      writes.push({ query: sql`UPDATE tenon_meta SET updated_at=${next} WHERE id=1 AND updated_at=${this.stamp}${conditions}`, expected: 1 })
    }
    for (const id of [...this.versions.keys()].sort()) {
      const version = this.versions.get(id)!
      writes.push({ query: sql`UPDATE workspaces SET version = version + 1 WHERE id = ${id} AND version = ${version}${writes.length ? sql`` : conditions}`, expected: 1 })
    }
    if (!writes.length) throw new Error('写事务缺少工作区或全局作用域')
    return writes
  }
}

async function optimistic<T>(db: D1, work: (repo: Repo) => Promise<T>, scope: Scope) {
  const window = new D1Window(db.rows)
  await window.start(scope)
  const repo = new Repo(db.rows, false, window)
  let result: T
  try {
    result = await work(repo)
  } catch (error) {
    // 并发期间读到的余额不足、撤权等业务错误也必须属于同一读窗口。
    if (!(error instanceof Conflict)) await window.validate()
    throw error
  }
  if (repo.writes.length) await db.atomic([...window.locks(), ...repo.writes])
  else await window.validate()
  return result
}

// 同一实例内让相同账户的突发请求依次预读，减少无效批次。跨实例仍由数据库裁决。
// 前一请求中断时等待有界，队列只传递完成信号，不传递事务、结果或连接。
const queues = new WeakMap<D1['atomic'], Map<string, Promise<void>>>()
async function queued<T>(db: D1, key: string, run: () => Promise<T>) {
  const queue = queues.get(db.atomic) ?? new Map<string, Promise<void>>()
  queues.set(db.atomic, queue)
  const prior = queue.get(key)
  let release!: () => void
  const signal = new Promise<void>(resolve => { release = resolve })
  queue.set(key, signal)
  try {
    if (prior) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try { await Promise.race([prior, new Promise<void>(resolve => { timer = setTimeout(resolve, 8000) })]) }
      finally { clearTimeout(timer) }
    }
    return await run()
  } finally {
    release()
    if (queue.get(key) === signal) queue.delete(key)
  }
}

// 只读事务不升级为写事务。跨表读取仍复用同一数据库快照，D1 校验乐观窗口。
export function readOnly<T>(db: RelationalDb, work: (repo: Repo) => Promise<T>, scope: Scope = { global: true, aggregate: true }): Promise<T> {
  const inspect = async (repo: Repo) => {
    Object.freeze(repo.writes)
    const rows = repo.rows
    repo.rows = query => {
      if (!repo.pg && !/^\s*(?:SELECT|WITH)\b/i.test(sqliteQuery(query).sql)) throw new Error('只读事务仅接受查询')
      return rows(query)
    }
    return work(repo)
  }
  if (db.kind === 'd1') return retry(db, inspect, scope)
  return db.read(rows => inspect(new Repo(rows, db.kind === 'postgres')))
}

export function access<T>(db: RelationalDb, work: (repo: Repo) => Promise<T>, scope: Scope = { global: true, aggregate: true }): Promise<T> {
  const run = () => retry(db, work, scope)
  return db.kind === 'd1' && 'queueKey' in scope && scope.queueKey ? queued(db, scope.queueKey, run) : run()
}

async function retry<T>(db: RelationalDb, work: (repo: Repo) => Promise<T>, scope: Scope): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      if (db.kind === 'd1') return await optimistic(db, work, scope)
      return await db.unit(async tx => {
        const repo = new Repo(tx.rows, db.kind === 'postgres')
        const result = await work(repo)
        if (repo.writes.length) await tx.apply(repo.writes)
        return result
      })
    } catch (error) {
      let cause: unknown = error
      while (cause instanceof Error && cause.cause) cause = cause.cause
      const code = cause instanceof Error && 'code' in cause ? cause.code : ''
      const unique = code === '23505' || (cause instanceof Error && /UNIQUE constraint failed/.test(cause.message))
      if (db.kind === 'd1' && attempt < 64 && (error instanceof Conflict || error instanceof BatchConflict)) {
        await new Promise(resolve => setTimeout(resolve, Math.random() * Math.min(32, 2 ** (attempt + 1))))
        continue
      }
      const transient = code === '40001' || code === '40P01'
      // 只有能重新 BEGIN 的最外层才可以重试。已中止的 PG 事务必须先回滚。
      if (db.kind === 'postgres' && !db.enlisted && attempt < 12 && (transient || (unique && attempt < 2))) {
        await new Promise(resolve => setTimeout(resolve, Math.random() * (attempt + 1) * 10))
        continue
      }
      if (unique || error instanceof Conflict || transient) throw new HttpError(409, '记录已变化，请重试')
      throw error
    }
  }
}

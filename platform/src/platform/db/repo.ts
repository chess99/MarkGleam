import { getTableName, sql, type SQL } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import * as schema from './schema.sqlite.ts'
import { HttpError } from '../storage.ts'
import { BatchConflict, type Reader, type RelationalDb, type Row, type Write } from './runtime.ts'

export type Table = keyof typeof schema
export const table = (key: Table) => sql.identifier(getTableName(schema[key]))
const layouts = new Map(Object.entries(schema).map(([key, value]) => [key, getTableConfig(value).columns]))
export const columns = (key: Table) => layouts.get(key)!
export const names = (fields: string[]) => sql.join(fields.map(k => sql.identifier(k)), sql`, `)
export function insert(key: Table, row: Row) {
  const fields = Object.keys(row)
  return sql`INSERT INTO ${table(key)} (${names(fields)}) VALUES (${sql.join(fields.map(k => sql`${row[k]}`), sql`, `)})`
}

// 驱动的原始 bigint、布尔值在数据库边界统一。业务层的可选字段省略 NULL。
export function decode(row: Row) {
  const result: Row = {}
  for (const [field, value] of Object.entries(row)) {
    if (value == null || field === 'workspace_id') continue
    const key = field.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
    if (key.endsWith('Json')) result[key.slice(0, -4)] = JSON.parse(String(value))
    else if (['enabled', 'read', 'verified', 'refunded', 'member'].includes(key)) result[key] = Boolean(value)
    else result[key] = /(_at|period_start|period_end|invite_until|until_ms)$/.test(field) ? (typeof value === 'string' && !/^-?\d+$/.test(value) ? Date.parse(value) : Number(value)) : value
  }
  return result
}

function encode(key: Table, data: Row) {
  const row: Row = {}
  for (const { name } of columns(key)) {
    // 新工作区使用数据库默认值，后续仅由批首的版本校验递增。
    if (key === 'workspaces' && name === 'version') continue
    const field = name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
    const json = field.endsWith('Json')
    const value = data[json ? field.slice(0, -4) : field]
    if (field === 'workspaceId' && value === undefined) continue
    row[name] = value === undefined ? null : json ? JSON.stringify(value) : value
  }
  return row
}

const keys: Partial<Record<Table, string[]>> = {
  verificationCodes: ['digest'], idempotencyReceipts: ['key'], appConfig: ['key'],
  userRoles: ['role_id', 'user_id'], workspaceMembers: ['workspace_id', 'user_id'],
  taskHolds: ['task_id', 'batch_id'], // @only ai
  redeemCodes: ['code'], redeemClaims: ['code', 'user_id'], redeemCampaignClaims: ['campaign_id', 'user_id'], // @only billing
}
type Entry = { key: Table; row: Row; pk: string[] }
export class Changes {
  entries = new Map<string, Entry>()
  add(key: Table, data: object) {
    const row = encode(key, data as Row)
    const pk = keys[key] ?? ['id']
    this.entries.set(JSON.stringify([key, ...pk.map(k => row[k])]), { key, row, pk })
  }
  // 只对已选中的实体生成列级变更。子表先删、父表先插。
  diff(next: Changes, now: number, workspace: Map<string, string>) {
    const updates: Write[] = [], deletes: Write[] = []
    for (const [id, { key, row, pk }] of this.entries) {
      const where = sql.join(pk.map(k => sql`${sql.identifier(k)} = ${row[k]}`), sql` AND `)
      const after = next.entries.get(id)?.row
      if (!after) {
        deletes.unshift({ query: sql`DELETE FROM ${table(key)} WHERE ${where}`, expected: 1 })
        continue
      }
      const changed = Object.keys(row).filter(k => row[k] !== after[k])
      if (!changed.length) continue
      if ('status' in row) where.append(sql` AND status = ${row.status}`)
      if (key === 'identityAccounts' && changed.includes('password')) where.append(sql` AND password = ${row.password}`)
      if (key === 'roles') where.append(sql` AND revision = ${row.revision}`)
      // @module billing
      if (key === 'redeemCodes' && changed.includes('used_count')) where.append(sql` AND disabled_at IS NULL AND used_count < limit_count AND expires_at > ${now}
        AND (campaign_id IS NULL OR EXISTS (
          SELECT 1 FROM redeem_campaigns WHERE id=redeem_codes.campaign_id AND status='active'
        ))`)
      if (key === 'redeemCodes' && changed.includes('disabled_at'))
        where.append(row.disabled_at == null ? sql` AND disabled_at IS NULL` : sql` AND disabled_at=${row.disabled_at}`)
      if (key === 'redeemClaims' && changed.includes('rights_json'))
        where.append(row.rights_json == null ? sql` AND rights_json IS NULL` : sql` AND rights_json=${row.rights_json}`)
      if (key === 'creditBatches') {
        const debit = Number(row.remaining) - Number(after.remaining)
        if (debit > 0) where.append(sql` AND remaining >= ${debit}`)
        where.append(sql` AND remaining = ${row.remaining} AND spent = ${row.spent}`)
      }
      // @end
      const set = changed.map(k => {
        if (key === 'redeemCodes' && k === 'used_count') return sql`used_count = used_count + 1` // @only billing
        return sql`${sql.identifier(k)} = ${after[k]}`
      })
      updates.push({ query: sql`UPDATE ${table(key)} SET ${sql.join(set, sql`, `)} WHERE ${where}`, expected: 1 })
    }
    const parents: Write[] = [], additions: Write[] = []
    for (const [id, { key, row }] of next.entries) {
      if (this.entries.has(id)) continue
      if (row.workspace_id === undefined && columns(key).some(c => c.name === 'workspace_id'))
        row.workspace_id = workspace.get(String(row.user_id)) ?? null
      const list = ['users', 'workspaces', 'workspaceMembers', 'plans', 'subscriptions', 'serviceAccounts'].includes(key) ? parents : additions
      const query = insert(key, row)
      if (key === 'redeemCampaignClaims') query.append(sql` ON CONFLICT (campaign_id, user_id) DO NOTHING`) // @only billing
      list.push({ query, expected: 1 })
    }
    // 新订阅须先于引用它的已有订单更新。
    return [...deletes, ...parents, ...updates, ...additions]
  }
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
    return rows.map(r => decode(r) as T)
  }
  json(column: string, field: string) {
    return this.pg ? sql`(${sql.identifier(column)}::jsonb ->> ${field}::text)` :
      sql`json_extract(${sql.identifier(column)}, ${'$.' + field})`
  }
}

class Conflict extends Error {}

export type Scope = { global: true; aggregate?: boolean } | { workspaces: readonly string[]; queueKey?: string }
type D1 = Extract<RelationalDb, { kind: 'd1' }>
// 工作区只新建、不删除，版本只增。全站统计、备份和维护还需检测任意工作区的插入及变动。
const total = sql`(SELECT CAST(COALESCE(SUM(version + 1), 0) AS TEXT) FROM workspaces)`
class D1Window {
  private versions = new Map<string, number>()
  private predicates: SQL[] = []
  private stamp?: number
  private rows: Reader
  constructor(rows: Reader) { this.rows = rows }

  async global(aggregate = false) {
    if (this.stamp !== undefined) return
    const [row] = await this.rows(sql`SELECT updated_at, ${aggregate ? total : sql`NULL`} AS total FROM tenon_meta WHERE id=1`)
    this.stamp = Number(row.updated_at)
    if (aggregate) this.guard(sql`${total} = ${row.total}`)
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
      if (attempt < 12 && (code === '40001' || code === '40P01' ||
          (db.kind === 'postgres' && unique && attempt < 2))) {
        await new Promise(resolve => setTimeout(resolve, Math.random() * (attempt + 1) * 10))
        continue
      }
      if (unique || error instanceof Conflict || code === '40001') throw new HttpError(409, '记录已变化，请重试')
      throw error
    }
  }
}

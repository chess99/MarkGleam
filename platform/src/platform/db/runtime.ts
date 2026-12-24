import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy'
import type * as pgSchema from './schema.pg.ts'
import type { D1Database } from '@cloudflare/workers-types'
import { sql, type SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { HttpError } from '../storage.ts'
import { bootstrapD1, type EnvMode } from './bootstrap.ts'
import * as schema from './schema.sqlite.ts'

// Worker 只导入本模块。Node 驱动由独立入口加载，调用方管理连接生命周期。
type TransactionalDb = {
  mode: EnvMode
  unit<T>(work: (unit: Unit) => Promise<T>): Promise<T>
  count(id: string, until: number): Promise<number>
  prune(now: number): Promise<number>
  atomic(writes: Writes): Promise<void>
}
// Business extensions reuse the same driver/connection. Schema registration enables
// db.query.*; table creation/migrations and application authorization remain explicit.
export function extendedSchema<B extends Record<string, unknown>, E extends Record<string, unknown>>(base:B, extra:E): B & E {
  for (const name of Object.keys(extra)) if (Object.hasOwn(base,name)) throw new Error('自建 schema 与系统导出重名：' + name)
  return { ...base, ...extra }
}
type SqlStore = TransactionalDb & (
  { kind: 'sqlite'; orm: SqliteRemoteDatabase<typeof schema>; withSchema<E extends Record<string, unknown>>(extension:E): SqliteRemoteDatabase<typeof schema & E> } |
  { kind: 'postgres'; orm: NodePgDatabase<typeof pgSchema>; withSchema<E extends Record<string, unknown>>(extension:E): NodePgDatabase<typeof pgSchema & E> } |
  { kind: 'turso'; orm: LibSQLDatabase<typeof schema>; withSchema<E extends Record<string, unknown>>(extension:E): LibSQLDatabase<typeof schema & E> }
)
export type RelationalDb = (SqlStore | Awaited<ReturnType<typeof openD1>>) & {
  policy?: { language?: 'en'|'zh'; adminEmail?: string; channels: string[]; afterCommit?(ids: string[]): void }
  close?(): Promise<void>
}
export type Row = Record<string, unknown>
export type Reader = (query: SQL) => Promise<Row[]>
// 业务事务的读取和受行数保护的写入必须使用同一连接。
export type Unit = { rows: Reader; apply(writes: Writes): Promise<void> }
export type Write = { query: SQL; expected: number }
export type Writes = readonly Write[]

// 仅批内断言中止能确认整批未提交。网络异常和返回值不完整不能据此重放。
export class BatchConflict extends HttpError {
  constructor() { super(409, '记录数量不符，操作已取消') }
}

export function validate(writes: Writes) {
  if (!writes.length || writes.some(w => !Number.isSafeInteger(w.expected) || w.expected < 1))
    throw new RangeError('原子写入需要正整数预期行数')
  // SQLite 的只读语句会沿用上一次写入的 changes()，不能作为条件写入。
  for (const { query } of writes) {
    if (!/^\s*(INSERT|UPDATE|DELETE)\b/i.test(dialect.sqlToQuery(query).sql))
      throw new TypeError('原子写入仅接受 INSERT、UPDATE 或 DELETE')
  }
}

export function checkChanges(actual: number | null | undefined, expected: number) {
  if (actual !== expected) throw new HttpError(409, '记录数量不符，操作已取消')
}

// 限流键包含时间窗口，计数和返回值由同一条语句产生。
export const hit = (id: string, until: number) => sql`
  INSERT INTO tenon_limits (id, hits, until_ms) VALUES (${id}, 1, ${until})
  ON CONFLICT (id) DO UPDATE SET hits = tenon_limits.hits + 1 RETURNING hits`
export const prune = (now: number) => sql`DELETE FROM tenon_limits WHERE until_ms < ${now}`

const dialect = new SQLiteSyncDialect()
export function sqliteQuery(query: SQL) {
  const { sql, params } = dialect.sqlToQuery(query)
  return { sql, params: params.map(value => {
    if (value === null || typeof value === 'string' || typeof value === 'number' || value instanceof Uint8Array)
      return value
    if (typeof value === 'boolean') return Number(value)
    throw new TypeError('不支持的 SQLite 参数类型')
  }) }
}

export async function openD1(db: D1Database, mode: EnvMode) {
  await bootstrapD1(db, mode)
  const orm = drizzle(db, { schema })
  function prepare(query: SQL) {
    const { sql, params } = sqliteQuery(query)
    return db.prepare(sql).bind(...params)
  }
  return {
    kind: 'd1' as const, mode,
    async rows(query: SQL) { return (await orm.all<Row>(query)) },
    orm,
    withSchema<E extends Record<string, unknown>>(extra:E) { return drizzle(db, { schema:extendedSchema(schema,extra) }) },
    async count(id: string, until: number) {
      const row = await prepare(hit(id, until)).first<{ hits: number }>()
      if (!row) throw new Error('未返回限流计数')
      return row.hits
    },
    async prune(now: number) { return (await prepare(prune(now)).run()).meta.changes },
    async atomic(writes: Writes) {
      validate(writes)
      // D1 返回结果时已经提交。紧随每次写入检查 changes()，不匹配时让
      // workspace_kind 约束在批内失败。正常路径插入零行，不访问全局元数据。
      const guard = `INSERT INTO workspaces (id, name, kind, owner_user_id, created_at)
        SELECT '', '', 'invalid', '', 0 WHERE changes() <> ?`
      const statements = writes.flatMap(({ query, expected }) => [prepare(query), db.prepare(guard).bind(expected)])
      const results = await db.batch(statements).catch((error: unknown) => {
        if (error instanceof Error && error.message.includes('workspace_kind')) throw new BatchConflict()
        throw error
      })
      if (results.length !== statements.length) throw new Error('D1 批处理结果不完整')
      writes.forEach(({ expected }, i) => checkChanges(results[2 * i]?.meta.changes, expected))
    },
  }
}

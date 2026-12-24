import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { drizzle as proxy, type RemoteCallback } from 'drizzle-orm/sqlite-proxy'
import { bootstrapSQLite } from './bootstrap.node.ts'
import { type EnvMode } from './bootstrap.ts'
import { checkChanges, extendedSchema, hit, prune, sqliteQuery, validate, type Unit, type Writes } from './runtime.ts'
import * as sqlite from './schema.sqlite.ts'

export { openPostgres } from './runtime.pg.ts'

// 同一连接上的普通查询也要排队，避免在另一个请求的事务内读到未提交的数据。
const queues = new WeakMap<DatabaseSync, Promise<void>>()
function enqueue<T>(db: DatabaseSync, work: () => Promise<T>) {
  const result = (queues.get(db) ?? Promise.resolve()).then(work)
  queues.set(db, result.then(() => {}, () => {}))
  return result
}

export async function openSQLite(db: DatabaseSync, mode: EnvMode) {
  await enqueue(db, async () => bootstrapSQLite(db, mode))
  const execute: RemoteCallback = async (sql, params: SQLInputValue[], method) => {
    const stmt = db.prepare(sql)
    if (method === 'run') return { rows: [], ...stmt.run(...params) }
    // 代理按列序号解码，联表时同名列不能经由对象键合并。
    stmt.setReturnArrays(true)
    if (method === 'get') return { rows: stmt.get(...params) as unknown as unknown[] }
    return { rows: stmt.all(...params) }
  }
  function adapter<S extends Record<string, unknown>>(schema:S) {
    const writer = proxy(execute, { schema })
    const reader = proxy((...args) => enqueue(db, () => execute(...args)), { schema })
    type Tx = Parameters<Parameters<typeof writer.transaction>[0]>[0]
    function transaction<T>(work: (tx: Tx) => Promise<T>, config: Parameters<typeof writer.transaction>[1] = {behavior:'immediate'}) {
      return enqueue(db, () => writer.transaction(work,config))
    }
    return Object.assign(reader, { transaction })
  }
  const orm = adapter(sqlite), transaction = orm.transaction
  return {
    kind: 'sqlite' as const, mode,
    unit<T>(work: (unit: Unit) => Promise<T>) {
      return transaction(async () => work({
        async rows(query) {
          const stmt = sqliteQuery(query)
          return db.prepare(stmt.sql).all(...stmt.params)
        },
        async apply(writes) {
          validate(writes)
          for (const w of writes) {
            const stmt = sqliteQuery(w.query)
            checkChanges(Number(db.prepare(stmt.sql).run(...stmt.params).changes), w.expected)
          }
        },
      }))
    },
    orm,
    withSchema<E extends Record<string, unknown>>(extra:E) { return adapter(extendedSchema(sqlite,extra)) },
    transaction,
    async count(id: string, until: number) {
      const query = sqliteQuery(hit(id, until))
      return enqueue(db, async () => Number(db.prepare(query.sql).get(...query.params)!.hits))
    },
    async prune(now: number) {
      const query = sqliteQuery(prune(now))
      return enqueue(db, async () => Number(db.prepare(query.sql).run(...query.params).changes))
    },
    async atomic(writes: Writes) {
      validate(writes)
      await transaction(async () => {
        for (const { query, expected } of writes) {
          const stmt = sqliteQuery(query)
          checkChanges(Number(db.prepare(stmt.sql).run(...stmt.params).changes), expected)
        }
      })
    },
  }
}

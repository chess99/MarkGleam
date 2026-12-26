import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { drizzle as proxy, type RemoteCallback } from 'drizzle-orm/sqlite-proxy'
import { bootstrapSQLite } from './bootstrap.node.ts'
import { onConnect, type EnvMode, type SchemaAction, verifySQLite } from './bootstrap.ts'
import { checkChanges, extendedSchema, hit, prune, sqliteQuery, validate, type Reader, type Unit, type Writes } from './runtime.ts'
import * as sqlite from './schema.sqlite.ts'

export async function openPostgres(...args: Parameters<typeof import('./runtime.pg.ts').openPostgres>) {
  return (await import('./runtime.pg.ts')).openPostgres(...args)
}

// 同一连接上的普通查询也要排队，避免在另一个请求的事务内读到未提交的数据。
const queues = new WeakMap<DatabaseSync, Promise<void>>()
function enqueue<T>(db: DatabaseSync, work: () => Promise<T>) {
  const result = (queues.get(db) ?? Promise.resolve()).then(work)
  queues.set(db, result.then(() => {}, () => {}))
  return result
}

export async function openSQLite(db: DatabaseSync, mode: EnvMode, action: SchemaAction = onConnect(mode)) {
  await enqueue(db, async () => {
    if (action === 'migrate') return bootstrapSQLite(db, mode)
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON')
    await verifySQLite(async query => db.prepare(query).get(), mode)
  })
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
  function sqliteUnit(): Unit {
    return {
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
    }
  }
  return {
    kind: 'sqlite' as const, mode,
    read<T>(work: (rows: Reader) => Promise<T>) {
      return transaction(async () => {
        // WITH 也可以引导写语句。让 SQLite 自身限制此连接的写入，退出事务前恢复原状态。
        const locked = db.prepare('PRAGMA query_only').get()?.query_only === 1
        if (!locked) db.exec('PRAGMA query_only=ON')
        try { return await work(sqliteUnit().rows) }
        finally { if (!locked) db.exec('PRAGMA query_only=OFF') }
      }, { behavior: 'deferred' })
    },
    sqliteUnit,
    unit<T>(work: (unit: Unit) => Promise<T>) {
      return transaction(() => work(sqliteUnit()))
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

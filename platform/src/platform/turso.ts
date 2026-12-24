import { createClient, type Client, type Config, type InStatement, type ResultSet, type Transaction } from '@libsql/client/http'
import { drizzle } from 'drizzle-orm/libsql/http'
import type { SQL } from 'drizzle-orm'
import { ensureEnvMode, metaDDL, read, seed, sqliteDDL, version, type EnvMode } from './db/bootstrap.ts'
import { migrations, migrationValues, recordMigrationSQL } from './db/migrations.ts'
import { checkChanges, extendedSchema, hit, prune, sqliteQuery, validate, type Reader, type Writes, type Unit } from './db/runtime.ts'
import * as schema from './db/schema.sqlite.ts'
import { priorPasswordColumnLite, priorIdentitySql } from './identity/prior.ts'

export function libsqlConfig(connection: string, authToken?: string): Config {
  const url = new URL(connection)
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol === 'file:') {
    if (url.host || authToken || url.search || url.hash || !url.pathname) throw new Error('本地 libSQL 文件不能附带远程凭据或参数')
    return { url: connection }
  }
  if (!url.hostname || url.username || url.password || url.search || url.hash || url.pathname !== '/' && url.pathname !== '' ||
      !(['https:', 'libsql:'].includes(url.protocol) || (local && url.protocol === 'http:')) ||
      (!local && !authToken)) throw new Error('Turso 需要安全的数据库地址和独立令牌')
  // Only HTTPS Hrana: never forward the bearer to a redirect target.
  if (url.protocol === 'libsql:') connection = 'https://' + url.host
  return { url: connection, authToken, fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, redirect: 'error' }) }
}
export async function connectLibsql(connection: string, token?: string) {
  const config = libsqlConfig(connection, token)
  if (config.url.startsWith('file:')) return (await import('@libsql/client/sqlite3')).createClient(config)
  return createClient(config)
}
function statement(q: SQL): InStatement {
  const { sql, params } = sqliteQuery(q)
  return { sql, args: params }
}
function records(rs: ResultSet) {
  return rs.rows.map(row => Object.fromEntries(rs.columns.map((name, i) => [name, row[i]])))
}
export async function readLibsql<T>(client: Client, inspect: (rows: Reader) => Promise<T>): Promise<T> {
  const tx = await client.transaction('read')
  try {
    const result = await inspect(async q => records(await tx.execute(statement(q))))
    await tx.commit()
    return result
  } finally { tx.close() }
}

async function initialize(client: Client, mode: EnvMode) {
  const tx = await client.transaction('write')
  try {
    const [, , meta] = await tx.batch([metaDDL, { sql: seed, args: [mode, version, Date.now()] }, read])
    ensureEnvMode(mode, records(meta)[0])
    await tx.batch(sqliteDDL)
    if ((await tx.execute(priorPasswordColumnLite)).rows.length) await tx.batch(priorIdentitySql(false))
    const checks = await tx.batch(migrations.map(({ check }) => ({
      sql: 'SELECT 1 FROM pragma_table_info(?) WHERE name=?', args: [check.table, check.column],
    })))
    const pending = migrations.flatMap((migration, i): InStatement[] => [
      ...(checks[i].rows.length ? [] : migration.sql),
      { sql: recordMigrationSQL, args: [...migrationValues(migration)] },
    ])
    if (pending.length) await tx.batch(pending)
    await tx.commit()
  } finally { tx.close() }
}

export async function openTurso(client: Client, mode: EnvMode) {
  await initialize(client, mode)
  const orm = drizzle(client, { schema })
  // In-process serialization avoids competing local writers; the provider's write transaction
  // also isolates other instances. A lost commit response is never replayed here.
  let tail = Promise.resolve()
  function write<T>(fn: (tx: Transaction) => Promise<T>) {
    const next = tail.then(async () => {
      const tx = await client.transaction('write')
      try { const result = await fn(tx); await tx.commit(); return result } finally { tx.close() }
    })
    tail = next.then(() => {}, () => {})
    return next
  }
  async function apply(tx: Transaction, writes: Writes) {
    validate(writes)
    const results = await tx.batch(writes.map(w => statement(w.query)))
    if (writes.length !== results.length) throw new Error('libSQL 返回不完整')
    results.forEach((r, i) => checkChanges(r.rowsAffected, writes[i].expected))
  }
  return {
    kind: 'turso' as const, mode, orm,
    withSchema<E extends Record<string, unknown>>(extra:E) { return drizzle(client,{schema:extendedSchema(schema,extra)}) },
    transaction: orm.transaction.bind(orm),
    unit<T>(fn: (u: Unit) => Promise<T>) {
      return write(tx => fn({ rows: async q => records(await tx.execute(statement(q))), apply: writes => apply(tx, writes) }))
    },
    async count(id: string, until: number) {
      return write(async tx => Number((await tx.execute(statement(hit(id, until)))).rows[0].hits))
    },
    async prune(now: number) { return write(async tx => (await tx.execute(statement(prune(now)))).rowsAffected) },
    async atomic(writes: Writes) { return write(tx => apply(tx, writes)) },
  }
}
export async function tursoStore(connection: string, token: string | undefined, mode: EnvMode) {
  const client = await connectLibsql(connection, token)
  try { return { ...await openTurso(client, mode), async close() { client.close() } } }
  catch (error) { client.close(); throw error }
}

import { createClient, type Client, type Config, type InStatement, type ResultSet, type Transaction } from '@libsql/client/http'
import { drizzle } from 'drizzle-orm/libsql/http'
import type { SQL } from 'drizzle-orm'
import { ensureEnvMode, historyDDL, metaDDL, read, seed, sqliteDDL, version, onConnect, verifySQLite, type SchemaAction, type EnvMode } from './db/bootstrap.ts'
import { indexDrift } from './db/indexes.ts'
import { MigrationError, migrations, projects, projectInventory, projectPlan, upgradeSQL, probes, migrationValues, recordMigrationSQL } from './db/migrations.ts'
import { checkChanges, extendedSchema, hit, prune, sqliteQuery, validate, type Reader, type Writes, type Unit } from './db/runtime.ts'
import * as schema from './db/schema.sqlite.ts'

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
    if (projects.length) {
      await tx.execute(historyDDL)
      const upgrades = projectPlan(records(await tx.execute(projectInventory(false)))).flatMap(step => upgradeSQL(step, false))
      if (upgrades.length) await tx.batch(upgrades)
    }
    await tx.batch(sqliteDDL)
    const [invalid] = records(await tx.execute(indexDrift(false)))
    if (invalid) throw new MigrationError('索引与定义不符 ' + invalid.idx)
    await tx.batch([...probes, ...migrations.map(m => ({ sql: recordMigrationSQL, args: [...migrationValues(m)] }))])
    if (projects.length) projectPlan(records(await tx.execute(projectInventory(false))))
    await tx.commit()
  } finally { tx.close() }
}

export async function openTurso(client: Client, mode: EnvMode, action: SchemaAction = onConnect(mode)) {
  if (action === 'migrate') await initialize(client, mode)
  else await verifySQLite(async query => records(await client.execute(query))[0], mode)
  // 身份、业务写入和扩展表事务共享同一串行队列。远端并发仍由数据库裁决。
  let tail: Promise<void> = Promise.resolve()
  function enqueue<T>(run: () => Promise<T>) {
    const next = tail.then(run)
    tail = next.then(() => {}, () => {})
    return next
  }
  function adapter<S extends Record<string, unknown>>(model: S) {
    const db = drizzle(client, { schema: model })
    const transaction = db.transaction.bind(db)
    db.transaction = (work, config) => enqueue(() => transaction(work, config))
    return db
  }
  const orm = adapter(schema)
  function write<T>(fn: (tx: Transaction) => Promise<T>) {
    return enqueue(async () => {
      const tx = await client.transaction('write')
      try { const result = await fn(tx); await tx.commit(); return result } finally { tx.close() }
    })
  }
  async function apply(tx: Transaction, writes: Writes) {
    validate(writes)
    const results = await tx.batch(writes.map(w => statement(w.query)))
    if (writes.length !== results.length) throw new Error('libSQL 返回不完整')
    results.forEach((r, i) => checkChanges(r.rowsAffected, writes[i].expected))
  }
  return {
    kind: 'turso' as const, mode, orm,
    withSchema<E extends Record<string, unknown>>(extra:E) { return adapter(extendedSchema(schema,extra)) },
    transaction: orm.transaction.bind(orm),
    read<T>(work: (rows: Reader) => Promise<T>) {
      return readLibsql(client, work)
    },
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
export async function tursoStore(connection: string, token: string | undefined, mode: EnvMode, action?: SchemaAction) {
  const client = await connectLibsql(connection, token)
  try { return { ...await openTurso(client, mode, action), async close() { client.close() } } }
  catch (error) { client.close(); throw error }
}

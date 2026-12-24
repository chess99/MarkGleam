import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { tursoStore } from './turso.ts'
import { Pool } from 'pg'
import { openSQLite, openPostgres } from './db/runtime.node.ts'
import type { EnvMode } from './db/bootstrap.ts'

export async function sqliteStore(directory: string, mode: EnvMode = 'sandbox') {
  if (directory !== ':memory:') mkdirSync(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(directory === ':memory:' ? directory : resolve(directory, 'tenon.sqlite'))
  try {
    return { ...await openSQLite(db, mode), async close() { db.close() } }
  } catch (error) { db.close(); throw error }
}

export async function postgresStore(connectionString: string, mode: EnvMode) {
  const db = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 8000 })
  db.on('error', () => console.error('数据库连接中断'))
  try {
    return { ...await openPostgres(db, mode), close: () => db.end() }
  } catch (error) { await db.end(); throw error }
}

export async function localStore(env: NodeJS.ProcessEnv) {
  const mode = env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production'
  const connection = env.DATABASE_URL || env.TURSO_DATABASE_URL
  if (!connection) return sqliteStore(env.TENON_DATA_DIR || '.data', mode)
  if (!URL.canParse(connection)) throw new Error('数据库连接串无效')
  if (/^postgres(ql)?:/i.test(connection)) return postgresStore(connection, mode)
  if (/^(?:libsql|https?|file):/i.test(connection)) return tursoStore(connection, env.TURSO_AUTH_TOKEN, mode)
  throw new Error('不支持此数据库连接类型')
}

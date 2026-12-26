import { existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openSQLite } from './db/runtime.node.ts'
import { MissingSchema, onConnect, type SchemaAction, type EnvMode } from './db/bootstrap.ts'

export async function sqliteStore(directory: string, mode: EnvMode = 'sandbox', action: SchemaAction = onConnect(mode)) {
  const file = directory === ':memory:' ? directory : resolve(directory, 'tenon.sqlite')
  if (action === 'verify' && !existsSync(file)) throw new MissingSchema()
  if (action === 'migrate' && directory !== ':memory:') mkdirSync(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(file)
  try {
    return { ...await openSQLite(db, mode, action), async close() { db.close() } }
  } catch (error) { db.close(); throw error }
}

export async function postgresStore(connectionString: string, mode: EnvMode, action?: SchemaAction) {
  const [{ Pool }, { openPostgres }] = await Promise.all([import('pg'), import('./db/runtime.pg.ts')])
  const db = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 8000 })
  db.on('error', () => console.error('数据库连接中断'))
  try {
    return { ...await openPostgres(db, mode, action), close: () => db.end() }
  } catch (error) { await db.end(); throw error }
}

// 生产卷路径保持固定。默认本机开发库与部署数据分开，显式目录由调用方选择。
export function dataDirectory(env: NodeJS.ProcessEnv) {
  return env.TENON_DATA_DIR || (env.TENON_SANDBOX === 'true' ? '.data/sandbox' : '.data')
}

export async function localStore(env: NodeJS.ProcessEnv, action?: SchemaAction) {
  const mode = env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production'
  const connection = env.DATABASE_URL || env.TURSO_DATABASE_URL
  if (!connection) return sqliteStore(dataDirectory(env), mode, action)
  if (!URL.canParse(connection)) throw new Error('数据库连接串无效')
  if (/^postgres(ql)?:/i.test(connection)) return postgresStore(connection, mode, action)
  if (/^(?:libsql|https?|file):/i.test(connection)) return (await import('./turso.ts')).tursoStore(connection, env.TURSO_AUTH_TOKEN, mode, action)
  throw new Error('不支持此数据库连接类型')
}

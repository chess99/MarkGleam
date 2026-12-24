import { priorPasswordColumnLite, priorIdentitySql } from '../identity/prior.ts'
import type { D1Database } from '@cloudflare/workers-types'
import { getTableName } from 'drizzle-orm'
import type { getTableConfig as pgConfig } from 'drizzle-orm/pg-core'
import { getTableConfig, SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { HttpError } from '../storage.ts'
import { migrateD1 } from './migrations.ts'
import * as sqlite from './schema.sqlite.ts'

export type EnvMode = 'sandbox' | 'production'
type TableConfig = ReturnType<typeof getTableConfig> | ReturnType<typeof pgConfig>
const dialect = new SQLiteSyncDialect()
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'
const names = (columns: { name: string }[]) => '(' + columns.map(c => quote(c.name)).join(', ') + ')'

// 仅处理本版 Schema 使用的普通列、主外键、静态检查和列索引。按外键依赖建表，
// 避免依赖模块导出顺序。生成 SQL 的标识符只来自本地 Drizzle 定义。
export function createDDL(tables: TableConfig[]) {
  const statements: string[] = []
  const remaining = new Map(tables.map(t => [t.name, t]))
  function create(table: TableConfig) {
    if (!remaining.delete(table.name)) return
    const columns = table.columns.map(c => {
      if ((c.default !== undefined && c.default !== 0) || c.isUnique || c.generated) throw new Error('未支持的列约束：' + c.name)
      return quote(c.name) + ' ' + c.getSQLType() + (c.notNull ? ' NOT NULL' : '') +
        (c.default === 0 ? ' DEFAULT 0' : '') + (c.primary ? ' PRIMARY KEY' : '')
    })
    if (table.uniqueConstraints.length) throw new Error('请使用唯一索引')
    for (const key of table.primaryKeys) columns.push('PRIMARY KEY ' + names(key.columns))
    for (const key of table.foreignKeys) {
      const ref = key.reference()
      const name = getTableName(ref.foreignTable)
      const parent = remaining.get(name)
      if (parent) create(parent)
      columns.push('FOREIGN KEY ' + names(ref.columns) + ' REFERENCES ' + quote(name) + names(ref.foreignColumns))
    }
    for (const check of table.checks) {
      const expr = dialect.sqlToQuery(check.value)
      if (expr.params.length) throw new Error('建表约束必须为静态表达式')
      columns.push('CONSTRAINT ' + quote(check.name) + ' CHECK (' + expr.sql + ')')
    }
    const name = quote(table.name)
    statements.push('CREATE TABLE IF NOT EXISTS ' + name + ' (' + columns.join(', ') + ')')
    for (const { config } of table.indexes) {
      if (!config.name || config.where) throw new Error('仅支持具名的普通列索引')
      const fields = config.columns.map(c => {
        if (!('name' in c) || !c.name) throw new Error('索引缺少列名')
        return { name: c.name }
      })
      statements.push('CREATE ' + (config.unique ? 'UNIQUE ' : '') + 'INDEX IF NOT EXISTS ' +
        quote(config.name) + ' ON ' + name + names(fields))
    }
  }
  create(remaining.get('tenon_meta')!)
  for (const table of remaining.values()) create(table)
  return statements
}

export const [metaDDL, ...sqliteDDL] = createDDL(Object.values(sqlite).map(getTableConfig))
export const version = 1
// 限流表与用户表可识别已初始化的应用库。环境标识丢失时拒绝重新认领。
export const insertMeta = 'INSERT INTO tenon_meta (id, env_mode, schema_version, updated_at)'
export const seed = `${insertMeta} SELECT 1, ?, ?, ?
  WHERE NOT EXISTS (SELECT 1 FROM sqlite_schema WHERE type='table' AND name IN ('tenon_limits', 'users'))
  ON CONFLICT (id) DO NOTHING`
export const read = 'SELECT env_mode, schema_version FROM tenon_meta WHERE id = 1'

export function ensureEnvMode(envMode: EnvMode, meta: unknown) {
  if (!meta || typeof meta !== 'object' || !('env_mode' in meta) || meta.env_mode !== envMode)
    throw new HttpError(503, '数据库环境不匹配，请为沙盒和生产使用不同的数据库')
  if (!('schema_version' in meta) || meta.schema_version !== version)
    throw new HttpError(503, '数据库结构版本不匹配')
}

export async function bootstrapD1(db: D1Database, mode: EnvMode) {
  // 先原子认领环境，校验成功后才允许创建业务表。中断后可安全重试。
  const result = await db.batch([db.prepare(metaDDL), db.prepare(seed).bind(mode, version, Date.now()), db.prepare(read)])
  ensureEnvMode(mode, result[2]?.results[0])
  await db.batch(sqliteDDL.map(statement => db.prepare(statement)))
  if (await db.prepare(priorPasswordColumnLite).first()) {
    try { await db.batch(priorIdentitySql(false).map(stmt=>db.prepare(stmt))) }
    catch (error) { if (await db.prepare(priorPasswordColumnLite).first()) throw error }
  }
  await migrateD1(db)
}

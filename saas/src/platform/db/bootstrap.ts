import type { D1Database } from '@cloudflare/workers-types'
import { getTableName } from 'drizzle-orm'
import type { getTableConfig as pgConfig } from 'drizzle-orm/pg-core'
import { getTableConfig, SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { HttpError } from '../storage.ts'
import { extensions } from './extensions.ts'
import { migrations, probes, migrationValues, recordMigrationSQL, version, projects, projectInventory,
  projectPlan, projectColumns, upgradeSQL, requireMigration, type Project } from './migrations.ts'
import { indexDrift } from './indexes.ts'
import * as sqlite from './schema.sqlite.ts'

export type EnvMode = 'sandbox' | 'production'
export type SchemaAction = 'verify' | 'migrate'
export const onConnect = (mode: EnvMode): SchemaAction => mode === 'sandbox' ? 'migrate' : 'verify'
type TableConfig = ReturnType<typeof getTableConfig> | ReturnType<typeof pgConfig>

const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'"
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'
const names = (columns: { name: string }[]) => '(' + columns.map(c => quote(c.name)).join(', ') + ')'

// 仅处理本版 Schema 使用的普通列、主外键、静态检查和列索引。按外键依赖建表，
// 避免依赖模块导出顺序。生成 SQL 的标识符只来自本地 Drizzle 定义。
export function createDDL(tables: TableConfig[], dialect: Pick<SQLiteSyncDialect, "sqlToQuery"> = new SQLiteSyncDialect()) {
  const statements: string[] = []
  const remaining = new Map(tables.map(t => [t.name, t]))
  function create(table: TableConfig) {
    if (!remaining.delete(table.name)) return
    const columns = table.columns.map(columnDdl)
    if (table.uniqueConstraints.length) throw new Error('请使用唯一索引')
    for (const key of table.primaryKeys) columns.push('PRIMARY KEY ' + names(key.columns))
    for (const key of table.foreignKeys) {
      const ref = key.reference()
      const name = getTableName(ref.foreignTable)
      const parent = remaining.get(name)
      if (parent) create(parent)
      columns.push('FOREIGN KEY ' + names(ref.columns) + ' REFERENCES ' + quote(name) + names(ref.foreignColumns) +
        (key.onDelete ? ' ON DELETE ' + key.onDelete : ''))
    }
    for (const check of table.checks) {
      const expr = dialect.sqlToQuery(check.value)
      if (expr.params.length) throw new Error('建表约束必须为静态表达式')
      columns.push('CONSTRAINT ' + quote(check.name) + ' CHECK (' + expr.sql + ')')
    }
    const name = quote(table.name)
    statements.push('CREATE TABLE IF NOT EXISTS ' + name + ' (' + columns.join(', ') + ')')
    for (const { config } of table.indexes) {
      if (!config.name) throw new Error('索引必须具名')
      const partial = config.where && dialect.sqlToQuery(config.where)
      if (partial?.params.length) throw new Error('索引条件必须为静态表达式')
      const fields = config.columns.map(c => {
        if (!('name' in c) || !c.name) throw new Error('索引缺少列名')
        return { name: c.name }
      })
      statements.push('CREATE ' + (config.unique ? 'UNIQUE ' : '') + 'INDEX IF NOT EXISTS ' +
        quote(config.name) + ' ON ' + name + names(fields) + (partial ? ' WHERE ' + partial.sql : ''))
    }
  }
  create(remaining.get('tenon_meta')!)
  for (const table of remaining.values()) create(table)
  return statements
}

function columnDdl(c: TableConfig['columns'][number]) {
  if ((c.default !== undefined && c.default !== 0 && typeof c.default !== 'string' && typeof c.default !== 'boolean') || c.isUnique || c.generated)
    throw new Error('未支持的列约束：' + c.name)
  return quote(c.name) + ' ' + c.getSQLType() + (c.notNull ? ' NOT NULL' : '') +
    (typeof c.default === 'string' ? ' DEFAULT ' + literal(c.default) : c.default === 0 ? ' DEFAULT 0' : typeof c.default === 'boolean' ? (c.default ? ' DEFAULT TRUE' : ' DEFAULT FALSE') : '') + (c.primary ? ' PRIMARY KEY' : '')
}

export function historyStatement(ddl: string[]) {
  const statement = ddl.find(sql => sql.startsWith('CREATE TABLE IF NOT EXISTS "schema_migrations"'))
  if (!statement) throw Error('缺少版本表定义')
  return statement
}

const sqliteTables = Object.values(sqlite).map(getTableConfig)
export const [metaDDL, ...sqliteDDL] = createDDL(sqliteTables)
export const historyDDL = historyStatement(sqliteDDL)
sqliteDDL.push(...extensions.flatMap(ext => Object.values(ext.sqlite ?? {})))
export { version }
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

// D1 只能在 batch 结束前确认行数。视图没有物理记录，断言失败只产生一种专用错误。
// 维护工作区序号时不变更全局配置版本，互不相关的工作区无需把此序号用作写入条件。
const d1Infra = {
  tenon_assert: 'CREATE VIEW IF NOT EXISTS tenon_assert AS SELECT 0 AS expected, 0 AS actual WHERE 0',
  tenon_assert_rows: `CREATE TRIGGER IF NOT EXISTS tenon_assert_rows INSTEAD OF INSERT ON tenon_assert
    WHEN NEW.actual <> NEW.expected BEGIN SELECT RAISE(ABORT, 'tenon_batch_count'); END`,
  ...Object.fromEntries(['INSERT', 'UPDATE', 'DELETE'].map(action => {
    const name = 'tenon_workspace_' + action.toLowerCase()
    return [name, `CREATE TRIGGER IF NOT EXISTS ${name} AFTER ${action} ON workspaces BEGIN
      UPDATE tenon_meta SET workspace_revision=workspace_revision+1 WHERE id=1;
    END`]
  })),
}
const d1DDL = [...sqliteDDL, ...Object.values(d1Infra)]

// 已安装模块由构建时的 schema 注册表确定。生产连接只读一次元数据，缺失时拒绝启动。
const expectedTables = Object.values(sqlite).map(t => literal(getTableName(t)))
const expectedIds = migrations.map(m => literal(m.id))
const infraNames = [...Object.keys(d1Infra), ...extensions.flatMap(ext => Object.keys(ext.sqlite ?? {}))].map(literal)
// D1 不支持条件 ALTER。单步升级只从声明的前一版本执行，并交由 Wrangler migrations 原子应用。
function d1ProjectReady(project: Project, target: number) {
  const prefix = literal(project.module + '.v')
  const current = literal(project.module + '.v' + target)
  const history = `EXISTS(SELECT 1 FROM schema_migrations WHERE id=${current}) AND
    NOT EXISTS(SELECT 1 FROM schema_migrations WHERE substr(id,1,length(${prefix}))=${prefix}
      AND (CAST(substr(id,length(${prefix})+1) AS INTEGER)>${target}
      OR CAST(substr(id,length(${prefix})+1) AS INTEGER)<=0
      OR id<>${prefix} || CAST(substr(id,length(${prefix})+1) AS INTEGER)))`
  const checks = project.tables.map(table => {
    const fields = projectColumns(project, table, target).map(literal)
    const source = `pragma_table_info(${literal(table.table)})`
    if (!fields.length) return 'NOT EXISTS(SELECT 1 FROM ' + source + ')'
    return `(SELECT count(*)=${fields.length} AND count(CASE WHEN name IN (${fields.join(',')}) THEN 1 END)=${fields.length} FROM ${source})`
  })
  return [history, ...checks].join(' AND ')
}

const projectChecks = projects.map(project => d1ProjectReady(project, project.version))
export const indexGuard = `NOT EXISTS (${indexDrift(false)})`
const checkSQLite = `SELECT env_mode, schema_version,
  ${indexGuard} AS indexes_ready,
  CASE WHEN ${projectChecks.join(' AND ') || '1'} THEN 1 ELSE 0 END AS projects_ready,
  (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN (${expectedTables.join(',')})) AS installed,
  (SELECT count(*) FROM sqlite_schema WHERE type IN ('view','trigger','index') AND name IN (${infraNames.join(',')})) AS infrastructure,
  (SELECT count(*) FROM schema_migrations WHERE id IN (${expectedIds.join(',')})) AS applied
  FROM tenon_meta WHERE id=1`

export class MissingSchema extends HttpError {
  constructor() { super(503, '数据库尚未完成迁移，请核对目标库和迁移记录') }
}

export async function verifySQLite(
  first: (query: string) => Promise<Record<string, unknown> | null | undefined>, mode: EnvMode, worker = false,
) {
  const row = await first(checkSQLite).catch((error: unknown) => {
    if (error instanceof Error && error.message.includes('no such table')) throw new MissingSchema()
    throw error
  })
  ensureEnvMode(mode, row)
  const infrastructure = infraNames.length - (worker ? 0 : Object.keys(d1Infra).length)
  if (row?.projects_ready !== 1 || row.indexes_ready !== 1 || Number(row.infrastructure) < infrastructure ||
      row.installed !== expectedTables.length || row.applied !== expectedIds.length) throw new MissingSchema()
}

export function verifyD1(db: D1Database, mode: EnvMode) {
  return verifySQLite(query => db.prepare(query).first(), mode, true)
}

function deploymentGuard(mode: EnvMode, test: string) {
  return `${insertMeta} SELECT 2, ${literal(mode)}, ${version}, 0 WHERE NOT (${test})`
}

function d1Step(mode: EnvMode, module: string, to: number) {
  const project = projects.find(p => p.module === module)
  const step = project?.steps.find(s => s.to === to)
  requireMigration(project && step, '未知项目升级步骤')
  return [
    deploymentGuard(mode, `EXISTS(SELECT 1 FROM tenon_meta WHERE id=1 AND env_mode=${literal(mode)} AND schema_version=${version}) AND ${d1ProjectReady(project,to - 1)}`),
    ...upgradeSQL(step, false),
    deploymentGuard(mode, d1ProjectReady(project,to)),
  ]
}

export function d1Upgrade(mode: EnvMode, module: string, to: number) {
  return d1Step(mode, module, to).join(';\n') + ';\n'
}

// 交由 Wrangler 在部署阶段执行。环境不符时由 CHECK 约束中止，避免接管已有库。
export function d1Schema(mode: EnvMode) {
  const records = migrations.map(m => `(${literal(m.id)},${literal(m.name)},unixepoch()*1000)`)
  return [
    metaDDL,
    `${insertMeta} SELECT 1, ${literal(mode)}, ${version}, unixepoch()*1000
      WHERE NOT EXISTS (SELECT 1 FROM sqlite_schema WHERE type='table' AND name IN ('tenon_limits','users'))
      ON CONFLICT(id) DO NOTHING`,
    `${insertMeta} SELECT 2, ${literal(mode)}, ${version}, 0
      WHERE NOT EXISTS (SELECT 1 FROM tenon_meta WHERE id=1 AND env_mode=${literal(mode)} AND schema_version=${version})`,
    historyDDL,
    ...projects.map((project, index) => {
      const prefix = literal(project.module + '.v')
      const fresh = `NOT EXISTS(SELECT 1 FROM schema_migrations WHERE substr(id,1,length(${prefix}))=${prefix})
        AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name IN (${project.tables.map(t => literal(t.table)).join(',') || 'NULL'}))`
      return deploymentGuard(mode, `(${fresh}) OR (${projectChecks[index]})`)
    }),
    ...d1DDL, ...probes, deploymentGuard(mode, indexGuard),
    `INSERT INTO schema_migrations(id,name,applied_at) VALUES ${records.join(',')} ON CONFLICT(id) DO NOTHING`,
  ].join(';\n') + ';\n'
}

export async function bootstrapD1(db: D1Database, mode: EnvMode) {
  // 先原子认领环境，校验成功后才允许创建业务表。中断后可安全重试。
  const result = await db.batch([db.prepare(metaDDL), db.prepare(seed).bind(mode, version, Date.now()), db.prepare(read)])
  ensureEnvMode(mode, result[2]?.results[0])
  const upgrades: string[] = []
  if (projects.length) {
    await db.prepare(historyDDL).run()
    const existing = await db.prepare(projectInventory(false)).all()
    upgrades.push(...projectPlan(existing.results).flatMap(step => d1Step(mode,step.module,step.to)))
  }
  // 结构、字段校验和版本记录在同一批内提交，任一语句失败都不留下半完成的变更。
  await db.batch([...[...upgrades, ...d1DDL, ...probes, deploymentGuard(mode, indexGuard)].map(query => db.prepare(query)),
    ...migrations.map(m => db.prepare(recordMigrationSQL).bind(...migrationValues(m)))])
}

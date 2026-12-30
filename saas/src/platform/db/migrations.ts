import { getTableColumns, getTableName, sql } from 'drizzle-orm'
import { indexDrift } from './indexes.ts'
import { projectModules } from '../../contracts/project.ts'
import { projectMigrations } from './project.migrations.ts'
import { tableOwners } from '../../contracts/modules.ts'
import { extensions } from './extensions.ts'
import * as schema from './schema.sqlite.ts'
import type { Reader, Row } from './runtime.ts'

export type ProjectMigration = {
  module: string
  to: number
  // 只列发生变化的表，值为迁移前的完整数据库列名。新表用空数组。
  before: Record<string, readonly string[]>
  sql: readonly (string | { sqlite: string | readonly string[]; postgres: string | readonly string[] })[]
}

export type Extension = {
  module: string
  version: number
  name: string
  upgrades?: readonly ProjectMigration[]
  sqlite?: Record<string, string>
  postgres?: string[]
  derivedTables?: string[]
  invalidReferences?: string[]
}

export const version = 2
const layouts = Object.values(schema).map(table => ({
  table: getTableName(table) as string,
  columns: Object.values(getTableColumns(table)).map(c => c.name),
}))

// 每个模块独立登记结构基线。禁止凭某个列的存在猜测和改写数据。
export const migrations = [{ module: 'core', version, name: '账户与站点' }, ...extensions].map(entry => ({
  id: entry.module + '.v' + entry.version,
  name: entry.name,
  tables: layouts.filter(({ table }) => (tableOwners.get(table) ?? 'core') === entry.module),
})).sort((a, b) => a.id.localeCompare(b.id))

if (new Set(migrations.map(m => m.id)).size !== migrations.length ||
    migrations.reduce((n, m) => n + m.tables.length, 0) !== layouts.length) throw new Error('数据表与模块迁移登记不一致')

export const recordMigrationSQL = 'INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING'
export const recordMigrationPG = recordMigrationSQL.replace('?, ?, ?', '$1, $2, $3')
export const migrationValues = ({ id, name }: typeof migrations[number]) => [id, name, Date.now()] as const

// 部署时先让数据库解析全部字段，不取业务行。缺列时拒绝为漂移的结构登记版本。
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'
export const probes = layouts.map(({ table, columns }) =>
  'SELECT ' + columns.map(c => 't.' + quote(c)).join(',') + ' FROM ' + quote(table) + ' t WHERE 1=0')

// 当前 Drizzle 定义只负责新库。已有库执行项目保存的逐版 SQL，不从新字段反推旧升级。
export class MigrationError extends Error {}
export function requireMigration(condition: unknown, message: string): asserts condition {
  if (!condition) throw new MigrationError(message)
}

function statements(step: ProjectMigration, pg: boolean) {
  return step.sql.flatMap(item => typeof item === 'string' ? item : pg ? item.postgres : item.sqlite)
}

// 内置模块复用逐版迁移和 D1 来源校验，只纳入声明过变更的表。
export const projects = extensions.filter(ext => ext.upgrades || Object.hasOwn(projectModules, ext.module))
  .map(({module, version, upgrades}) => {
  const entry = migrations.find(m => m.id === module + '.v' + version)!
  const steps = [...(upgrades ?? projectMigrations.filter(step => step.module === module))].sort((a,b) => a.to - b.to)
  requireMigration(steps.length === version - 1, '模块迁移步骤不完整 ' + module)
  for (const [i, step] of steps.entries()) {
    requireMigration(step.module === module && step.to === i + 2, '模块迁移必须从 v2 逐版递增 ' + module)
    requireMigration(Array.isArray(step.sql) && step.sql.length > 0, '项目迁移缺少 SQL ' + module)
    for (const [table, columns] of Object.entries(step.before)) {
      requireMigration(entry.tables.some(t => t.table === table) && Array.isArray(columns) &&
        columns.every(c => typeof c === 'string' && c.length > 0) && new Set(columns).size === columns.length,
        '迁移的来源表或列无效 ' + table)
    }
    // 迁移来自受版本控制的应用源码。事务、版本登记和 D1 分批由运行器统一管理。
    for (const text of [...statements(step, false), ...statements(step, true)]) {
      requireMigration(typeof text === 'string' && /^\s*(?:ALTER|CREATE|DROP|INSERT|UPDATE|DELETE|WITH)\b/i.test(text) &&
        !text.includes(';'), '每项须为一条不含分号的结构或数据变更语句 ' + module + '.v' + step.to)
    }
  }
  if (!upgrades) requireMigration(projectModules[module].tables.length === entry.tables.length, '项目表与注册信息不一致 ' + module)
  const tables = upgrades ? entry.tables.filter(t => steps.some(step => Object.hasOwn(step.before, t.table))) : entry.tables
  return { module, version, steps, tables }
})
for (const step of projectMigrations)
  requireMigration(Object.hasOwn(projectModules, step.module), '迁移模块未登记 ' + step.module)
export type Project = typeof projects[number]

export function projectVersion(project: Project, ids: string[]) {
  const prefix = project.module + '.v'
  let current = 0
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue
    const value = Number(id.slice(prefix.length))
    requireMigration(Number.isSafeInteger(value) && value > 0 && value <= project.version && id === prefix + value,
      '项目数据库版本高于当前程序或记录无效 ' + id)
    current = Math.max(current, value)
  }
  return current
}

export function projectColumns(project: Project, table: Project['tables'][number], version: number) {
  // 某一版的列集合由下一次修改这张表时保存的 before 确定。
  const next = project.steps.find(step => step.to > version && Object.hasOwn(step.before, table.table))
  return next ? next.before[table.table] : table.columns
}

const literal = (s: string) => "'" + s.replaceAll("'", "''") + "'"

// 每个已执行的中间步骤都和数据一起提交。空库只记录当前结构的基线。
export function upgradeSQL(step: ProjectMigration, pg: boolean) {
  const id = literal(step.module + '.v' + step.to)
  const clock = pg ? '(EXTRACT(EPOCH FROM CURRENT_TIMESTAMP)*1000)::bigint' : 'unixepoch()*1000'
  return [...statements(step, pg),
    `INSERT INTO schema_migrations(id,name,applied_at) VALUES (${id},${literal(step.module)},${clock})`]
}

// 引导阶段先创建版本登记表。字段与当前版本在同一个事务中读取。
export function projectInventory(pg: boolean) {
  const names = projects.flatMap(p => p.tables.map(t => literal(t.table))).join(',') || 'NULL'
  const fields = pg
    ? 'SELECT table_name, column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name IN (' + names + ')'
    : "SELECT s.name AS table_name, p.name AS column_name FROM sqlite_schema s JOIN pragma_table_info(s.name) p WHERE s.type='table' AND s.name IN (" + names + ')'
  return "SELECT NULL AS table_name, id AS column_name FROM schema_migrations UNION ALL " + fields
}

export function projectPlan(inventory: Row[]) {
  const ids = inventory.filter(row => row.table_name === null).map(row => String(row.column_name))
  const plans: ProjectMigration[] = []
  for (const project of projects) {
    const current = projectVersion(project, ids)
    for (const table of project.tables) {
      const actual = new Set(inventory.filter(row => row.table_name === table.table).map(row => String(row.column_name)))
      if (!current) {
        requireMigration(!actual.size, '既有项目表缺少版本登记 ' + table.table)
        continue
      }
      const expected = projectColumns(project, table, current)
      for (const field of expected) requireMigration(actual.has(field),
        '项目字段与版本不符 ' + table.table + '.' + field)
      requireMigration(actual.size === expected.length, '项目表含未登记字段 ' + table.table)
    }
    if (current) plans.push(...project.steps.filter(step => step.to > current))
  }
  return plans
}

export async function inspectMigrations(rows: Reader, pg: boolean) {
  const fields = await rows(pg
    ? sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema=current_schema()`
    : sql`SELECT s.name AS table_name, p.name AS column_name FROM sqlite_schema s
        JOIN pragma_table_info(s.name) p WHERE s.type='table' AND s.name NOT GLOB 'sqlite_*'`)
  const current = new Map<string, Set<string>>()
  for (const { table_name, column_name } of fields) {
    const name = String(table_name)
    if (!current.has(name)) current.set(name, new Set())
    current.get(name)!.add(String(column_name))
  }
  const history = current.has('schema_migrations')
    ? await rows(sql`SELECT id,name,applied_at FROM schema_migrations ORDER BY id`) : []
  const applied = history.map(row => ({ id: String(row.id), name: String(row.name), appliedAt: Number(row.applied_at) }))
  const projectFields = Object.fromEntries(projects.flatMap(project => project.tables.map(({table}) =>
    [table, [...(current.get(table) ?? [])]])))
  projectPlan([...fields, ...applied.map(({id}) => ({table_name:null, column_name:id}))])
  const invalid = await rows(sql.raw(indexDrift(pg)))
  const pending = []
  for (const { id, name, tables } of migrations) {
    const missingTables = tables.filter(t => !current.has(t.table)).map(t => t.table)
    const missingColumns = tables.flatMap(({ table, columns }) => current.has(table)
      ? columns.filter(col => !current.get(table)!.has(col)).map(col => table + '.' + col) : [])
    const invalidIndexes = invalid.filter(row => current.has(String(row.tbl)) && tables.some(t => t.table === row.tbl))
      .map(row => String(row.idx)).sort()
    if (missingTables.length || missingColumns.length || invalidIndexes.length || !applied.some(row => row.id === id)) {
      const project = projects.find(p => id === p.module + '.v' + p.version)
      const current = project && projectVersion(project, applied.map(step => step.id))
      const upgrades = current && project ? project.steps.filter(step => step.to > current)
        .map(step => ({module:step.module, to:step.to, sql:statements(step,pg)})) : []
      pending.push({ id, name, missingTables, missingColumns, ...(invalidIndexes.length && { invalidIndexes }), ...(upgrades.length && { upgrades }) })
    }
  }
  return { applied, pending, known: migrations.length, projectFields }
}

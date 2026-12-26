import { validTimelineContext } from '../contracts/timeline.ts'
import { ArchiveError, ensure, encoder, decodeFrames } from './backup-stream.ts'
import { extensions } from './db/extensions.ts'
import { open, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { localStore, dataDirectory } from './local.ts'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, statSync } from 'node:fs'
import { getTableName, sql } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { tableOwners } from '../contracts/modules.ts'
import * as schema from './db/schema.sqlite.ts'
import { validOrigin } from './acquisition.ts'
import { previewModules, reconcileModules } from './db/reconcile.ts'
import { syncOwner } from './identity/owner.ts'
import { bootstrapSQLite } from './db/bootstrap.node.ts'
import { inspectMigrations, MigrationError } from './db/migrations.ts'
import { d1Schema, d1Upgrade, createDDL, ensureEnvMode, type EnvMode } from './db/bootstrap.ts'
import { readOnly as inspectStore, columns, names, primaryKey, Repo, type Table } from './db/repo.ts'
import { sqliteQuery, type Reader, type RelationalDb, type Row } from './db/runtime.ts'

const derived = new Set(extensions.flatMap(e => e.derivedTables ?? []))
type Scope = 'all' | 'installed'
type Data = Record<string, Row[]>
type Archive = { createdAt: number; version: number; mode: EnvMode; tables: Data; scope?: Scope; retained?: Data }
const keys = new Map(Object.entries(schema).map(([key, t]) => [getTableName(t) as string, key as Table]))
const tables = createDDL(Object.values(schema).map(getTableConfig))
  .flatMap(ddl => /^CREATE TABLE IF NOT EXISTS "([^"]+)"/.exec(ddl)?.slice(1) ?? [])

async function discover(rows: Reader, pg: boolean) {
  const found = await rows(pg
    ? sql`SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema=current_schema() AND table_type='BASE TABLE' ORDER BY table_name`
    : sql`SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name`)
  const names = found.map(row => String(row.name))
  const extras = names.filter(name => !keys.has(name))
  return { names, retained: extras.filter(name => tableOwners.has(name)), unmanaged: extras.filter(name => !tableOwners.has(name)) }
}

export function inspectDbTables(store: RelationalDb) {
  return inspectStore(store, repo => tableReport(repo.rows, repo.pg, store.mode, store.kind))
}

async function tableReport(rows: Reader, pg: boolean, mode: EnvMode, kind: RelationalDb['kind']) {
  const { names } = await discover(rows, pg)
  const [meta] = names.includes('tenon_meta') ? await rows(sql`SELECT env_mode, schema_version FROM tenon_meta WHERE id=1`) : []
  const installedTables: Record<string, number> = Object.create(null)
  const retainedTables: Record<string, { module: string; rows: number }> = Object.create(null)
  const unmanagedTables: Record<string, number> = Object.create(null)
  for (const name of names) {
    // 自定义表名来自数据库目录，双引号也须作为标识符的一部分处理。
    const identifier = sql.raw('"' + name.replaceAll('"', '""') + '"')
    const [row] = await rows(sql`SELECT COUNT(*) AS n FROM ${identifier}`)
    const count = Number(row.n)
    if (keys.has(name)) installedTables[name] = count
    else if (tableOwners.has(name)) retainedTables[name] = { module: tableOwners.get(name)!, rows: count }
    else unmanagedTables[name] = count
  }
  return { mode, kind, envMode: meta?.env_mode ?? null, schemaVersion: meta?.schema_version ?? null,
    installedTables, retainedTables, unmanagedTables }
}

// SQLite 的布尔列和 PostgreSQL 的 bigint 在原始查询中分别返回整数和字符串。
function normalize(table: string, rows: Row[]) {
  const fields = columns(keys.get(table)!)
  for (const row of rows) for (const c of fields) {
    const value = row[c.name]
    if (c.dataType === 'boolean' && (value === 0 || value === 1)) row[c.name] = Boolean(value)
    if (c.dataType === 'date' && value instanceof Date) row[c.name] = value.getTime()
    // node-postgres via Drizzle may expose a PostgreSQL timestamptz as an offset-qualified string.
    if (c.dataType === 'date' && typeof value === 'string' && /(?:Z|[+-]\d\d(?::?\d\d)?)$/i.test(value))
      row[c.name] = Date.parse(value)
    if (c.dataType === 'number' && typeof value === 'string' && /^-?\d+$/.test(value)) row[c.name] = Number(value)
  }
  return rows
}

const transient = new Set(['identity_sessions', 'identity_verifications', 'identity_challenges', 'verification_codes'])
const invalid = '备份数据不完整或引用无效'
const empty = '数据库为空，没有可备份的应用数据'
const pageSize = 64
type Header = Omit<Archive, 'tables' | 'retained'> & { tables: string[]; retained: string[] }
type Page = [string, Row[]]

function plain(value: unknown): value is Row {
  return !!value && typeof value === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(value))
}

// 保留表没有安装时只能从数据库目录读取主键。动态标识符只接受此版本登记的表和普通列。
async function pageKey(repo: Repo, name: string) {
  if (keys.has(name)) return primaryKey(keys.get(name)!)
  ensure(tableOwners.has(name), invalid)
  const rows = await repo.rows(repo.pg
    ? sql`SELECT k.column_name AS name FROM information_schema.table_constraints t
        JOIN information_schema.key_column_usage k USING (constraint_schema, constraint_name, table_schema, table_name)
        WHERE t.table_schema=current_schema() AND t.constraint_type='PRIMARY KEY' AND t.table_name=${name} ORDER BY k.ordinal_position`
    : sql`SELECT name FROM pragma_table_info(${name}) WHERE pk>0 ORDER BY pk`)
  ensure(rows.length && rows.every(row => /^[a-z_][a-z0-9_]*$/.test(String(row.name))), invalid)
  return rows.map(row => String(row.name))
}

async function* pages(repo: Repo, selected: string[]): AsyncGenerator<Page> {
  for (const name of selected) {
    if (transient.has(name)) continue
    const pk = await pageKey(repo, name), order = names(pk)
    const where = name === 'credentials' ? sql`id NOT IN ('pending:email','pending:r2')` :
      name === 'app_config' ? sql`key<>'identity:sandbox-key'` : sql`1=1`
    let cursor: unknown[] = []
    for (;;) {
      const next = cursor.length ? sql`AND (${order}) > (${sql.join(cursor.map(v => sql`${v}`), sql`, `)})` : sql``
      const batch = await repo.rows(sql`SELECT * FROM ${sql.identifier(name)} WHERE ${where} ${next}
        ORDER BY ${order} LIMIT ${pageSize}`)
      if (batch.length) {
        cursor = pk.map(k => batch.at(-1)![k])
        yield [name, keys.has(name) ? normalize(name, batch) : batch]
      }
      if (batch.length < pageSize) break
    }
  }
}

// 小型程序内快照，命令行的备份和恢复不走内存聚合路径。
export function snapshot(db: RelationalDb) {
  return inspectStore(db, async repo => {
    const data: Data = Object.create(null)
    for (const name of tables) data[name] = []
    for await (const [name, rows] of pages(repo, tables)) data[name].push(...rows)
    return data
  })
}

type Sink = (chunk: Buffer) => Promise<void>
function writeArchive(store: RelationalDb, password: string, scope: Scope, sink: () => Sink) {
  return inspectStore(store, repo => exportRows(repo, store.mode, password, scope, sink()))
}

async function exportRows(repo: Repo, mode: EnvMode, password: string, scope: Scope, emit: Sink) {
  const { header, frame } = encoder(password)
  ensureEnvMode(mode, (await repo.rows(sql`SELECT env_mode,schema_version FROM tenon_meta WHERE id=1`))[0])
  const { retained, unmanaged } = await discover(repo.rows, repo.pg)
  const info: Header = { version: 3, createdAt: Date.now(), mode, scope, tables, retained: scope === 'all' ? retained : [] }
  await emit(header)
  await emit(frame(info))
  let populated = false
  for await (const [name, rows] of pages(repo, [...tables, ...info.retained])) {
    if (!['tenon_meta', 'tenon_limits', 'schema_migrations'].includes(name)) populated = true
    // 大行单独成帧，正常行按查询页聚合，限制峰值内存和单次写入。
    let batch: Row[] = [], bytes = 0
    for (const row of rows) {
      const count = Buffer.byteLength(JSON.stringify(row))
      if (bytes + count > 1024 * 1024 && batch.length) {
        await emit(frame([name, batch]))
        batch = []
        bytes = 0
      }
      batch.push(row)
      bytes += count
    }
    if (batch.length) await emit(frame([name, batch]))
  }
  ensure(populated, empty)
  await emit(frame(null))
  return { skippedRetainedTables: scope === 'installed' ? retained : [], unmanagedTables: unmanaged }
}

export async function backup(store: RelationalDb, password: string, options: { scope?: Scope } = {}) {
  let output: Buffer[] = []
  await writeArchive(store, password, options.scope ?? 'all', () => {
    output = []
    return async chunk => { output.push(chunk) }
  })
  return Buffer.concat(output)
}

function validateRow(table: string, row: Row) {
  const fields = columns(keys.get(table)!)
  ensure(plain(row) && Object.keys(row).length === fields.length, invalid)
  for (const c of fields) {
    const value = row[c.name]
    ensure(value === null ? !c.notNull : typeof value === (c.dataType === 'date' ? 'number' : c.dataType), invalid)
    if (c.dataType === 'date' && value !== null) ensure(!Number.isNaN(new Date(Number(value)).valueOf()), invalid)
    if (typeof value === 'number') ensure(Number.isSafeInteger(value), invalid)
    if (typeof value === 'string' && c.name.endsWith('_json')) JSON.parse(value)
    if (value != null && c.enumValues) ensure(c.enumValues.includes(String(value)), invalid)
  }
  if (table === 'agent_tokens') ensure(row.credential_version === null || Number(row.credential_version) >= 1, invalid)
  if (table === 'workspaces') ensure(Number(row.version) >= 0, invalid)
  if (table === 'submissions') {
    ensure(row.cover === null || ['none', 'weave', 'hills', 'orbit'].includes(String(row.cover)), invalid)
    ensure(Number.isSafeInteger(row.review_version) && Number(row.review_version) >= 0, invalid)
    ensure(row.review_note === null || typeof row.review_note === 'string' && row.review_note.length <= 500, invalid)
    const url = new URL(String(row.url))
    ensure(url.protocol === 'https:' && !url.username && !url.password, invalid)
  }
  if (table === 'timeline_events' && row.context_json !== null)
    ensure(validTimelineContext(JSON.parse(String(row.context_json))), invalid)
  if (table === 'redeem_codes' && row.credit_days !== null)
    ensure(Number(row.credit_days) >= 1 && Number(row.credit_days) <= 3650, invalid)
  if (table === 'identity_invitations')
    ensure((Number(row.used_count) === 0) === (row.used_at === null), invalid)
  if (table === 'signup_origins') {
    const { id, created_at, ...origin } = row
    ensure(validOrigin(origin), invalid)
  }
}

function validateRelations(db: DatabaseSync) {
  for (const table of tables) {
    const fields = columns(keys.get(table)!)
    if (fields.some(c => c.name === 'workspace_id') && fields.some(c => c.name === 'user_id') && table !== 'audit_logs')
      ensure(!db.prepare(`SELECT 1 FROM "${table}" t WHERE NOT EXISTS
        (SELECT 1 FROM workspace_members m WHERE m.user_id=t.user_id AND m.workspace_id=t.workspace_id) LIMIT 1`).get(), invalid)
  }
  for (const query of [
    "SELECT 1 FROM users u WHERE u.provisioned_at IS NOT NULL AND (SELECT COUNT(*) FROM workspaces w WHERE w.kind='personal' AND w.owner_user_id=u.id)<>1",
    "SELECT 1 FROM workspaces w WHERE NOT EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=w.owner_user_id AND m.role='owner')",
    ...extensions.flatMap(ext => ext.invalidReferences ?? []),
  ]) ensure(!db.prepare(query + ' LIMIT 1').get(), invalid)
}

function* fromObject(archive: Archive) {
  ensure(plain(archive.tables) && (archive.retained === undefined || plain(archive.retained)), invalid)
  const { tables, retained = {}, ...header } = archive
  yield { ...header, tables: Object.keys(tables), retained: Object.keys(retained) }
  for (const [name, rows] of [...Object.entries(tables), ...Object.entries(retained)]) {
    ensure(Array.isArray(rows), invalid)
    for (let i = 0; i < rows.length; i += pageSize) yield [name, rows.slice(i, i + pageSize)]
  }
}

function checkHeader(raw: unknown): Header {
  ensure(plain(raw), invalid)
  const { version, mode, scope, tables: installed, retained, createdAt } = raw
  ensure(version === 3 && Number.isSafeInteger(createdAt) && Number(createdAt) > 0, invalid)
  ensure(mode === 'production' || mode === 'sandbox', invalid)
  ensure(scope === 'all' || scope === 'installed' || scope === undefined, invalid)
  ensure(Array.isArray(installed) && installed.every(name => keys.has(name)), invalid)
  ensure(Array.isArray(retained) && retained.every(name => tableOwners.has(name)), invalid)
  ensure(scope !== 'installed' || retained.length === 0, invalid)
  const present = new Set([...installed, ...retained])
  ensure(present.size === installed.length + retained.length && tables.every(name => present.has(name)), invalid)
  return raw as Header
}

function* batches(rows: Row[], width: number) {
  // 预留绑定参数，兼容 libSQL、SQLite 和 PostgreSQL 的单条语句限制。
  const count = Math.floor(900 / width)
  ensure(count > 0, invalid)
  for (let offset = 0; offset < rows.length; offset += count) yield rows.slice(offset, offset + count)
}

// 临时 SQLite 由引擎独占并在 close 时删除。限制页缓存，外键在文件尾认证通过后统一核对。
// 保留离线主外键和跨表业务校验，不在生产库上试写，也不把整库明文读入堆。
function stage(frames: Generator<unknown>, materialize = false) {
  const header = checkHeader(frames.next().value)
  const { mode, tables: installed, retained } = header
  const retainedTables = Object.fromEntries(retained.map(name => [name, 0]))
  const data: Archive = { ...header, tables: {}, retained: header.scope === 'all' ? {} : undefined }
  if (materialize) {
    for (const table of installed) data.tables[table] = []
    for (const table of retained) data.retained![table] = []
  }
  const db = new DatabaseSync('')
  try {
    bootstrapSQLite(db, mode)
    db.exec(`PRAGMA cache_size=-4096; PRAGMA temp_store=FILE;
      DELETE FROM tenon_meta; DELETE FROM schema_migrations;
      BEGIN; PRAGMA defer_foreign_keys=ON;`)
    const statements = new Map<string, ReturnType<DatabaseSync['prepare']>>()
    let populated = false
    for (const page of frames) {
      ensure(Array.isArray(page) && page.length === 2, invalid)
      const [name, rows] = page as Page
      const prior = Object.hasOwn(retainedTables, name)
      ensure(typeof name === 'string' && (prior || installed.includes(name)) && !transient.has(name), invalid)
      ensure(Array.isArray(rows) && rows.length > 0 && rows.length <= pageSize && rows.every(plain), invalid)
      if (!['tenon_meta','tenon_limits','schema_migrations'].includes(name)) populated = true
      if (prior) retainedTables[name] += rows.length
      if (materialize) (prior ? data.retained! : data.tables)[name].push(...rows)
      if (!keys.has(name)) {
        ensure(rows.every(row => Object.values(row).every(v => v === null || typeof v === 'string' ||
          typeof v === 'boolean' || Number.isSafeInteger(v))), invalid)
        continue
      }
      if (prior) normalize(name, rows)
      for (const row of rows) validateRow(name, row)
      if (derived.has(name)) continue
      const fields = columns(keys.get(name)!).map(c => c.name)
      const values = '(' + fields.map(() => '?').join(',') + ')'
      for (const batch of batches(rows, fields.length)) {
        const key = name + ':' + batch.length
        let stmt = statements.get(key)
        if (!stmt) {
          stmt = db.prepare(`INSERT INTO "${name}" ("${fields.join('","')}") VALUES ${batch.map(() => values).join(',')}`)
          statements.set(key, stmt)
        }
        stmt.run(...batch.flatMap(row => fields.map(k => {
          const value = row[k]
          return typeof value === 'boolean' ? Number(value) : value as string | number | null
        })))
      }
    }
    ensure(populated, empty)
    db.exec('COMMIT')
    ensureEnvMode(mode, db.prepare('SELECT * FROM tenon_meta WHERE id=1').get())
    validateRelations(db)
    const skippedRetainedTables = retained.filter(name => !keys.has(name) && retainedTables[name] > 0)
    return { db, header, data, retainedTables, skippedRetainedTables }
  } catch (error) {
    db.close()
    if (error instanceof ArchiveError) throw error
    throw new ArchiveError(invalid)
  }
}

export function verify(bytes: Buffer, password: string): Archive {
  const staged = stage(decodeFrames(bytes, password), true)
  staged.db.close()
  return staged.data
}

export async function restore(store: RelationalDb, archive: Archive, sandbox: boolean, preserveAgents = false,
                              options: { skipRetained?: boolean } = {}) {
  const staged = stage(fromObject(archive))
  try { return await importRows(store, staged, sandbox, preserveAgents, options.skipRetained) }
  finally { staged.db.close() }
}

function offline(db: DatabaseSync) {
  return new Repo(async query => {
    const stmt = sqliteQuery(query)
    return db.prepare(stmt.sql).all(...stmt.params)
  }, false)
}

async function* restorePages(staged: ReturnType<typeof stage>, now: number, pg = false,
                             preserveAgents = false): AsyncGenerator<Page> {
  const active = tables.filter(name => !derived.has(name) && !['tenon_meta','schema_migrations'].includes(name))
  for await (const [table, rows] of pages(offline(staged.db), active)) {
    const fields = columns(keys.get(table)!)
    const items = rows.filter(row => !(table === 'app_config' && (
      row.key === 'module:billing:seeded' && !keys.has('plans') && staged.retainedTables.plans !== 0 ||
      row.key === 'module:affiliate:cursor' && !keys.has('referrals'))))
    for (const row of items) {
      if (pg) for (const c of fields)
        if (c.dataType === 'date' && row[c.name] !== null) row[c.name] = new Date(Number(row[c.name]))
      if (table === 'identity_invitations' && Number(row.used_count) < Number(row.max_uses)) row.revoked_at ??= now
      if (table === 'agent_tokens' && !preserveAgents) row.revoked_at ??= now
    }
    if (!items.length) continue
    yield [table, items]
  }
}

async function importRows(store: RelationalDb, staged: ReturnType<typeof stage>, sandbox: boolean,
                          preserveAgents: boolean, skipRetained = false) {
  const { header: { mode }, skippedRetainedTables } = staged
  if (skippedRetainedTables.length && !skipRetained) {
    const labels = skippedRetainedTables.map(name => tableOwners.get(name) + ': ' + name)
    throw new ArchiveError('备份包含未安装模块的历史表（' + labels.join('，') + '），请先安装对应模块或使用 --skip-retained')
  }
  ensure(mode === (sandbox ? 'sandbox' : 'production') && mode === store.mode, '恢复环境与快照不一致')
  ensure(store.kind !== 'd1', '恢复命令需要 SQLite、Turso 或 PostgreSQL 连接')
  await store.unit(async tx => {
    const { retained } = await discover(tx.rows, store.kind === 'postgres')
    const managed = [...tables, ...retained]
    if (store.kind === 'postgres')
      await tx.rows(sql`LOCK TABLE ${names(managed)} IN ACCESS EXCLUSIVE MODE`)
    ensureEnvMode(mode, (await tx.rows(sql`SELECT * FROM tenon_meta WHERE id=1`))[0])
    const application = managed.filter(t => t !== 'tenon_meta' && t !== 'schema_migrations')
    const occupied = sql.join(application.map(t => sql`EXISTS(SELECT 1 FROM ${sql.identifier(t)})`), sql` OR `)
    ensure(!(await tx.rows(sql`SELECT 1 WHERE ${occupied}`)).length, '目标库已有数据，已取消恢复')
    const now = Date.now()
    for await (const [table, items] of restorePages(staged, now, store.kind === 'postgres', preserveAgents)) {
      const fields = columns(keys.get(table)!)
      await tx.apply(Array.from(batches(items, fields.length), batch => {
        const values = batch.map(row => sql`(${sql.join(fields.map(c => sql`${row[c.name]}`), sql`, `)})`)
        return { query: sql`INSERT INTO ${sql.identifier(table)} (${names(fields.map(c => c.name))})
          VALUES ${sql.join(values, sql`, `)}`, expected: batch.length }
      }))
    }
    await tx.apply([{ query: sql`UPDATE tenon_meta SET updated_at=${now} WHERE id=1`, expected: 1 }])
  })
  return { skippedRetainedTables }
}

// 预演只打开只读快照，允许初次部署时尚未建表。
async function preview(env: NodeJS.ProcessEnv) {
  return readOnly(env, async (rows, pg) => {
    const { names } = await discover(rows, pg)
    if (names.includes('tenon_meta') || names.includes('users')) {
      const [meta] = await rows(sql`SELECT env_mode, schema_version FROM tenon_meta WHERE id=1`)
      ensureEnvMode(env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production', meta)
    }
    return previewModules(new Repo(rows, pg), names)
  })
}

async function readOnly<T>(env: NodeJS.ProcessEnv, inspect: (rows: Reader, pg: boolean) => Promise<T>) {
  const connectionString = env.DATABASE_URL || env.TURSO_DATABASE_URL
  if (connectionString) {
    if (/^(?:file|libsql|https?):/i.test(connectionString)) {
      const { connectLibsql, readLibsql } = await import('./turso.ts')
      const client = await connectLibsql(connectionString, env.TURSO_AUTH_TOKEN)
      try { return await readLibsql(client, rows => inspect(rows, false)) } finally { client.close() }
    }
    ensure(/^postgres(ql)?:/i.test(connectionString), '不支持此数据库连接类型')
    const [{ Pool }, { drizzle }] = await Promise.all([import('pg'), import('drizzle-orm/node-postgres')])
    const pool = new Pool({ connectionString, connectionTimeoutMillis: 8000 })
    try {
      return await drizzle(pool).transaction(tx => inspect(async q => (await tx.execute(q)).rows, true),
        { isolationLevel: 'repeatable read', accessMode: 'read only' })
    } finally { await pool.end() }
  }
  const file = resolve(dataDirectory(env), 'tenon.sqlite')
  const exists = env.TENON_DATA_DIR !== ':memory:' && existsSync(file)
  // 静止的 WAL 库即使只读打开也可能创建 -wal 和 -shm。已有日志时必须由 SQLite
  // 读取一致快照，不能用 immutable 忽略尚未合并的提交。
  const hasJournal = () => existsSync(file + '-wal') || existsSync(file + '-journal')
  const initial = exists && !hasJournal() ? statSync(file, { bigint: true }) : null
  const database = initial ? pathToFileURL(file).href + '?immutable=1' : file
  const db = exists ? new DatabaseSync(database, { readOnly: true }) : new DatabaseSync(':memory:')
  try {
    db.exec('BEGIN')
    const result = await inspect(async query => {
      const stmt = sqliteQuery(query)
      return db.prepare(stmt.sql).all(...stmt.params)
    }, false)
    if (initial) {
      const current = statSync(file, { bigint: true })
      ensure(!hasJournal() && initial.ino === current.ino && initial.mtimeNs === current.mtimeNs,
        '检查期间数据库有变化，请重新执行')
    }
    return result
  } finally { db.close() }
}

// Read-only, stable snapshot; keep the live audit trail and never overwrite an archive.
export async function archiveAudit(env:NodeJS.ProcessEnv, path:string, before:string) {
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(before) && Number.isFinite(Date.parse(before)) &&
    new Date(before).toISOString().slice(0,10)===before,'Use a UTC cutoff date (YYYY-MM-DD)')
  const parent=await realpath(dirname(resolve(path))), destination=resolve(parent,basename(path))
  for (const dir of ['public','src','dist','.output','.output-worker','.git']) {
    if (!existsSync(dir)) continue
    const fromPublic=relative(await realpath(dir),parent)
    ensure(isAbsolute(fromPublic) || fromPublic==='..' || fromPublic.startsWith('..'+sep),'Choose a private archive directory')
  }
  const mode=env.TENON_SANDBOX==='true'?'sandbox':'production'
  const output=await open(destination,'wx',0o600)
  try {
    const count=await readOnly(env,async rows=>{
      const [meta]=await rows(sql`SELECT env_mode,schema_version FROM tenon_meta WHERE id=1`); ensureEnvMode(mode,meta)
      let count=0,at=-1,id=''
      while(true){
        const page=await rows(sql`SELECT id,user_id,agent_id,operation,status,target_id,duration_ms,created_at FROM audit_logs
          WHERE created_at<${Date.parse(before)} AND (created_at>${at} OR (created_at=${at} AND id>${id}))
          ORDER BY created_at,id LIMIT 500`)
        if(!page.length)break
        for (const row of page) await output.writeFile(JSON.stringify(row)+'\n')
        const tail=page[page.length-1];at=Number(tail.created_at);id=String(tail.id);count+=page.length
      }
      return count
    })
    await output.sync();return {mode,before,count}
  }finally{await output.close()}
}

async function privateFile(path: string) {
  const parent = await realpath(dirname(resolve(path)))
  for (const dir of ['public', 'dist', 'src', '.output', '.output-worker', '.git']) {
    if (!existsSync(dir)) continue
    const delta = relative(await realpath(dir), parent)
    ensure(isAbsolute(delta) || delta === '..' || delta.startsWith('..' + sep), '禁止将备份保存到公开资源或源代码目录')
  }
  return open(path, 'wx', 0o600)
}

// 输出只能在空的独立 D1 上执行。字符串写成 UTF-8 十六进制，避免 SQL 分隔符、换行与 NUL 破坏导入脚本。
async function exportD1(staged: ReturnType<typeof stage>, path: string) {
  ensure(!staged.skippedRetainedTables.length, '请先安装备份中所有有记录的模块')
  const mode = process.env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production'
  ensure(staged.header.mode === mode, '恢复环境与快照不一致')
  const output = await privateFile(path)
  const literal = (value: unknown) => value === null ? 'NULL' :
    typeof value === 'string' ? "CAST(X'" + Buffer.from(value).toString('hex') + "' AS TEXT)" : String(Number(value))
  try {
    const managed = Array.from(new Set([...tables, ...tableOwners.keys()]))
    ensure(managed.every(k => /^[a-z_][a-z0-9_]*$/.test(k)), invalid)
    const schema = d1Schema(mode)
    const split = schema.indexOf(';\n') + 2
    await output.writeFile(schema.slice(0, split))
    await output.writeFile(`INSERT INTO tenon_meta(id,env_mode,schema_version,updated_at)
      SELECT 2,'${mode}',0,0 WHERE EXISTS(SELECT 1 FROM tenon_meta)
        OR EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name IN ('${managed.filter(k => k !== 'tenon_meta').join("','")}'));\n`)
    await output.writeFile(schema.slice(split))
    for await (const [name, rows] of restorePages(staged, Date.now())) {
      const fields = columns(keys.get(name)!).map(c => c.name)
      const prefix = `INSERT INTO "${name}" ("${fields.join('","')}") VALUES `
      let block = ''
      for (const row of rows) {
        const line = prefix + '(' + fields.map(k => literal(row[k])).join(',') + ');\n'
        ensure(Buffer.byteLength(line) < 100_000, '单行超过 D1 SQL 导入大小上限，请使用平台原生恢复')
        block += line
      }
      await output.writeFile(block)
    }
    await output.sync()
  } finally { await output.close() }
}

async function main([command, path, ...options]: string[]) {
  const usage = '用法 npm run db -- d1-schema <文件.sql> | d1-upgrade <模块> <目标版本> <文件.sql> | d1-backup <导出库.sqlite> <快照> | d1-restore <快照> <新文件.sql> | status | migrate [--dry-run] | inspect | sync-owner | reconcile [--batch-size 1..1000] [--drain] [--dry-run] | backup <文件> [--scope all|installed] | verify <文件> | restore <文件> [--preserve-agents] [--skip-retained] | audit-archive <文件.jsonl> --before YYYY-MM-DD'
  const output = (report: object) => console.log(JSON.stringify({ ok: true, command, ...report }))
  let store: RelationalDb | undefined
  try {
    if (command === 'd1-upgrade') {
      const [target, file] = options
      ensure(path && options.length === 2 && /^\d+$/.test(target) && file && !file.startsWith('-'), usage)
      const mode = process.env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production'
      await writeFile(file, d1Upgrade(mode, path, Number(target)), { flag:'wx', mode:0o600 })
      return output({ mode, module:path, version:Number(target), path:file })
    }
    if (command === 'd1-schema') {
      ensure(path && !path.startsWith('-') && !options.length, usage)
      const mode = process.env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production'
      await writeFile(path, d1Schema(mode), { flag: 'wx', mode: 0o600 })
      return output({ mode, path })
    }
    if(command==='audit-archive'){
      ensure(path && options.length===2 && options[0]==='--before','audit-archive <new-private.jsonl> --before YYYY-MM-DD')
      output(await archiveAudit(process.env,path,options[1]));return
    }
    if (command === 'status' || command === 'migrate') {
      ensure(path === undefined || (command === 'migrate' && path === '--dry-run' && !options.length), usage)
      const mode = process.env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production'
      const before = await readOnly(process.env, async (rows, pg) => {
        const kind = pg ? 'postgres' : /^(?:file|libsql|https?):/i.test(process.env.DATABASE_URL || process.env.TURSO_DATABASE_URL || '') ? 'turso' : 'sqlite'
        const { applied, pending, projectFields } = await inspectMigrations(rows, pg)
        const tables = command === 'status' ? await tableReport(rows, pg, mode, kind) : {}
        return { mode, kind, ...tables, projectFields, appliedMigrations: applied, pendingMigrations: pending }
      })
      if (command === 'status') return output(before)
      if (path === '--dry-run') return output({ dryRun: true, ...before })
      store = await localStore(process.env, 'migrate')
      const after = await inspectStore(store, repo => inspectMigrations(repo.rows, repo.pg))
      ensure(!after.pending.length, '数据库迁移未完成')
      const alreadyApplied = before.appliedMigrations.map(m => m.id)
      const appliedNow = after.applied.map(m => m.id).filter(id => !alreadyApplied.includes(id))
      return output({ mode, kind: store.kind, appliedNow, alreadyApplied, appliedMigrations: after.applied, pendingMigrations: after.pending })
    }
    if (command === 'sync-owner') {
      ensure(!path && !options.length && process.env.TENON_SANDBOX !== 'true' &&
        /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(process.env.ADMIN_EMAIL?.trim() ?? ''), '请在正式环境设置有效的 ADMIN_EMAIL')
      store = await localStore(process.env, 'verify')
      const changed = await syncOwner(store, process.env.ADMIN_EMAIL!)
      return output({ changed })
    }
    if (command === 'reconcile') {
      let batchSize: number | undefined, dryRun = false, drain = false
      const flags = path === undefined ? [] : [path, ...options]
      while (flags.length) {
        const flag = flags.shift()
        if (flag === '--dry-run' && !dryRun) dryRun = true
        else if (flag === '--drain' && !drain) drain = true
        else if (flag === '--batch-size' && batchSize === undefined) {
          const value = flags.shift()
          ensure(value && /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 1000, usage)
          batchSize = Number(value)
        } else throw new ArchiveError(usage)
      }
      if (dryRun) return output(await preview(process.env))
      store = await localStore(process.env)
      return output(await reconcileModules(store, { batchSize, drain: drain || batchSize === undefined }))
    }
    if (command === 'inspect') {
      ensure(path === undefined, usage)
      store = await localStore(process.env)
      return output(await inspectDbTables(store))
    }
    ensure(path && !path.startsWith('--'), usage)
    let scope: Scope = 'all'
    const offlineFile = command === 'd1-backup' ? path : undefined
    if (offlineFile) {
      ensure(options.length === 1 && options[0] && !options[0].startsWith('-'), usage)
      path = options.shift()!
    } else if (command === 'd1-restore') {
      ensure(options.length === 1 && options[0] && !options[0].startsWith('-'), usage)
    } else if (command === 'backup') {
      if (options.length) {
        ensure(options.length === 2 && options[0] === '--scope' && (options[1] === 'all' || options[1] === 'installed'), usage)
        scope = options[1]
      }
    } else if (command === 'restore') {
      ensure(new Set(options).size === options.length && options.every(opt => ['--preserve-agents', '--skip-retained'].includes(opt)), usage)
    } else ensure(command === 'verify' && !options.length, usage)
    const password = process.env.TENON_BACKUP_PASSWORD || ''
    ensure(password.length >= 16, '请提供至少 16 个字符的 TENON_BACKUP_PASSWORD')
    let report: { skippedRetainedTables?: string[]; unmanagedTables?: string[] } = {}
    if (command === 'backup' || offlineFile) {
      const file = await privateFile(path)
      try {
        const sink = (chunk: Buffer) => file.writeFile(chunk)
        if (offlineFile) {
          const db = new DatabaseSync(offlineFile, { readOnly: true })
          try {
            db.exec('PRAGMA trusted_schema=OFF; BEGIN')
            report = await exportRows(offline(db), process.env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production', password, scope, sink)
          } finally { db.close() }
        } else {
          store = await localStore(process.env)
          report = await writeArchive(store, password, scope, () => sink)
        }
        await file.sync()
      } finally { await file.close() }
    }
    const input = await open(path, 'r')
    try {
      const staged = stage(decodeFrames(input.fd, password))
      try {
        const { header, retainedTables } = staged
        if (command === 'd1-restore') await exportD1(staged, options[0])
        if (command === 'restore') {
          const sandbox = process.env.TENON_SANDBOX === 'true'
          ensure(header.mode === (sandbox ? 'sandbox' : 'production'), '恢复环境与快照不一致')
          store = await localStore(process.env, 'migrate')
          report = await importRows(store, staged, sandbox, options.includes('--preserve-agents'), options.includes('--skip-retained'))
        }
        output({ mode: header.mode, sourceVersion: header.version, createdAt: header.createdAt, scope: header.scope,
          retainedTables, ...report })
      } finally { staged.db.close() }
    } finally { await input.close() }
  } finally { await store?.close?.() }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch(error => {
    const reason = error instanceof ArchiveError || error instanceof MigrationError ? error.message :
      error?.code === 'EEXIST' ? '目标文件已存在，未覆盖' : '操作失败，请检查文件路径、权限及数据库连接'
    console.error(JSON.stringify({ ok: false, error: reason }))
    process.exitCode = 1
  })
}

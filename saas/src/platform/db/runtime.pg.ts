import type { Pool } from 'pg'
import { extensions } from './extensions.ts'
import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core'
import { drizzle as postgres } from 'drizzle-orm/node-postgres'
import { createDDL, historyStatement, ensureEnvMode, insertMeta, read, version, onConnect, type EnvMode, type SchemaAction } from './bootstrap.ts'
import { indexDrift } from './indexes.ts'
import { MigrationError, migrations, projects, projectInventory, projectPlan, upgradeSQL, probes, migrationValues, recordMigrationPG } from './migrations.ts'
import { checkChanges, extendedSchema, hit, prune, validate, type Reader, type Unit, type Writes } from './runtime.ts'
import * as pg from './schema.pg.ts'

const pgSeed = `${insertMeta} SELECT 1, $1, $2, $3
  WHERE NOT EXISTS (SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name IN ('tenon_limits', 'users'))
  ON CONFLICT (id) DO NOTHING`

export async function bootstrapPostgres(pool: Pool, mode: EnvMode, [meta, ...ddl]: string[]) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(20261216)')
    await client.query(meta)
    await client.query(pgSeed, [mode, version, Date.now()])
    ensureEnvMode(mode, (await client.query(read)).rows[0])
    if (projects.length) {
      await client.query(historyStatement(ddl))
      const existing = await client.query(projectInventory(true))
      const upgrades = projectPlan(existing.rows).flatMap(step => upgradeSQL(step, true))
      if (upgrades.length) await client.query(upgrades.join(';\n'))
    }
    await client.query([...ddl, ...probes].join(';\n'))
    const [invalid] = (await client.query(indexDrift(true))).rows
    if (invalid) throw new MigrationError('索引与定义不符 ' + invalid.idx)
    for (const step of migrations) await client.query(recordMigrationPG, [...migrationValues(step)])
    if (projects.length) projectPlan((await client.query(projectInventory(true))).rows)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

const postgresTables = Object.values(pg).map(getTableConfig)
const postgresDDL = createDDL(postgresTables, new PgDialect())
postgresDDL.push(...extensions.flatMap(ext => ext.postgres ?? []))

export async function openPostgres(pool: Pool, mode: EnvMode, action: SchemaAction = onConnect(mode)) {
  if (action === 'verify') {
    // Node 和 Hyperdrive 共用只读启动检查，生产进程无需 DDL 权限。
    const projectFields = projects.length
      ? `, (SELECT json_agg(inventory) FROM (${projectInventory(true)}) AS inventory) AS project_fields` : ''
    const status = await pool.query(`SELECT env_mode, schema_version, NOT EXISTS (${indexDrift(true)}) AS indexes_ready, ARRAY(SELECT id FROM schema_migrations) AS applied
      ${projectFields} FROM tenon_meta WHERE id=1`)
    ensureEnvMode(mode, status.rows[0])
    const ids: unknown = status.rows[0].applied
    if (status.rows[0].indexes_ready !== true || !Array.isArray(ids) || !migrations.every(m => ids.includes(m.id))) throw new Error('数据库尚未完成迁移')
    if (projects.length) projectPlan(status.rows[0].project_fields ?? [])
  } else await bootstrapPostgres(pool, mode, postgresDDL)
  const orm = postgres(pool, { schema: pg })
  return {
    kind: 'postgres' as const, mode,
    read<T>(work: (rows: Reader) => Promise<T>) {
      // 同一请求内的权限、余额和分页总数必须来自同一快照。
      return orm.transaction(tx => work(async query => (await tx.execute(query)).rows),
        { isolationLevel: 'repeatable read', accessMode: 'read only' })
    },
    unit<T>(work: (unit: Unit) => Promise<T>) {
      return orm.transaction(tx => work({
        rows: async query => (await tx.execute(query)).rows,
        async apply(writes) {
          validate(writes)
          for (const w of writes) checkChanges((await tx.execute(w.query)).rowCount, w.expected)
        },
      }), { isolationLevel: 'serializable' })
    },
    orm,
    withSchema<E extends Record<string, unknown>>(extra:E) { return postgres(pool,{schema:extendedSchema(pg,extra)}) },
    transaction: orm.transaction.bind(orm),
    async count(id: string, until: number) {
      const { rows } = await orm.execute<{ hits: number }>(hit(id, until))
      return rows[0].hits
    },
    async prune(now: number) { return (await orm.execute(prune(now))).rowCount! },
    async atomic(writes: Writes) {
      validate(writes)
      await orm.transaction(async tx => {
        for (const { query, expected } of writes) checkChanges((await tx.execute(query)).rowCount, expected)
      })
    },
  }
}

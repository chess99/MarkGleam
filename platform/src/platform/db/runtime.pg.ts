import type { Pool } from 'pg'
import { priorPasswordColumnPG, priorIdentitySql } from '../identity/prior.ts'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { drizzle as postgres } from 'drizzle-orm/node-postgres'
import { createDDL, ensureEnvMode, insertMeta, read, version, type EnvMode } from './bootstrap.ts'
import { migrations, migrationValues, recordMigrationPG } from './migrations.ts'
import { checkChanges, extendedSchema, hit, prune, validate, type Unit, type Writes } from './runtime.ts'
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
    await client.query(ddl.join(';\n'))
    if ((await client.query(priorPasswordColumnPG)).rowCount) for (const stmt of priorIdentitySql(true)) await client.query(stmt)
    for (const migration of migrations) {
      const { table, column } = migration.check
      const existing = await client.query('SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 AND column_name=$2', [table, column])
      if (!existing.rowCount) for (const stmt of migration.sql) await client.query(stmt)
      await client.query(recordMigrationPG, [...migrationValues(migration)])
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

const postgresDDL = createDDL(Object.values(pg).map(getTableConfig))

export async function openPostgres(pool: Pool, mode: EnvMode, initialized = false) {
  if (initialized) {
    // Edge uses the Node migration command, never runs DDL under a request identity.
    const status = await pool.query('SELECT env_mode, schema_version, ARRAY(SELECT id FROM schema_migrations) AS applied FROM tenon_meta WHERE id=1')
    ensureEnvMode(mode, status.rows[0])
    const ids: unknown = status.rows[0].applied
    if (!Array.isArray(ids) || !migrations.every(m => ids.includes(m.id))) throw new Error('数据库尚未完成迁移')
  } else await bootstrapPostgres(pool, mode, postgresDDL)
  const orm = postgres(pool, { schema: pg })
  return {
    kind: 'postgres' as const, mode,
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

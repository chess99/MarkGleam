import { priorPasswordColumnLite, priorIdentitySql } from '../identity/prior.ts'
import type { DatabaseSync } from 'node:sqlite'
import { ensureEnvMode, insertMeta, metaDDL, read, seed, sqliteDDL, version, type EnvMode } from './bootstrap.ts'
import { migrations, migrationValues, recordMigrationSQL } from './migrations.ts'

export function bootstrapSQLite(db: DatabaseSync, mode: EnvMode) {
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;')
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(metaDDL)
    db.prepare(seed).run(mode, version, Date.now())
    ensureEnvMode(mode, db.prepare(read).get())
    for (const statement of sqliteDDL) db.exec(statement)
    if (db.prepare(priorPasswordColumnLite).get()) for (const stmt of priorIdentitySql(false)) db.exec(stmt)
    const record = db.prepare(recordMigrationSQL)
    for (const migration of migrations) {
      const { table, column } = migration.check
      if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').get(table, column))
        for (const stmt of migration.sql) db.exec(stmt)
      record.run(...migrationValues(migration))
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

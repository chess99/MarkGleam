import type { DatabaseSync } from 'node:sqlite'
import { ensureEnvMode, historyDDL, metaDDL, read, seed, sqliteDDL, version, type EnvMode } from './bootstrap.ts'
import { indexDrift } from './indexes.ts'
import { MigrationError, migrations, projects, projectInventory, projectPlan, upgradeSQL, probes, migrationValues, recordMigrationSQL } from './migrations.ts'

export function bootstrapSQLite(db: DatabaseSync, mode: EnvMode) {
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;')
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(metaDDL)
    db.prepare(seed).run(mode, version, Date.now())
    ensureEnvMode(mode, db.prepare(read).get())
    if (projects.length) {
      db.exec(historyDDL)
      const updates = projectPlan(db.prepare(projectInventory(false)).all()).flatMap(step => upgradeSQL(step, false))
      for (const statement of updates) db.exec(statement)
    }
    for (const statement of sqliteDDL) db.exec(statement)
    for (const probe of probes) db.prepare(probe)
    const invalid = db.prepare(indexDrift(false)).get()
    if (invalid) throw new MigrationError('索引与定义不符 ' + invalid.idx)
    const record = db.prepare(recordMigrationSQL)
    for (const step of migrations) record.run(...migrationValues(step))
    if (projects.length) projectPlan(db.prepare(projectInventory(false)).all())
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

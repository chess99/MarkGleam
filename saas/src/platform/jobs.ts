import { activeProviders } from '../providers/index.ts'
import type { Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'

export async function resumeTasks(db: RelationalDb, deployment: Settings) {
  if (db.mode !== 'production' || deployment.TENON_SANDBOX === 'true') return
  for (const module of activeProviders()) await module.resume?.(db, deployment)
}

export function startTaskTimer(db: RelationalDb, settings: Settings) {
  if (!activeProviders().some(module => module.resume) || db.mode !== 'production') return
  let active = false
  setInterval(() => {
    if (active) return
    active = true
    void resumeTasks(db, settings).catch(() => console.error('暂时无法检查异步作品')).finally(() => { active = false })
  }, 15_000).unref()
}

import { sql } from 'drizzle-orm'
import { insert, type Repo } from '../../../../platform/db/repo.ts'

// 注册和旧库补齐共用同一标记。已有商品或管理员清空过的目录都保持原样。
export const seedKey = 'module:billing:seeded'
export async function prepareCatalog(repo: Repo, now: number, dryRun = false, hasPlans = true) {
  const key = seedKey
  const populated = hasPlans ? sql`EXISTS(SELECT 1 FROM plans)` : sql`FALSE`
  const [state] = await repo.rows(sql`SELECT ${populated} AS populated,
    EXISTS(SELECT 1 FROM app_config WHERE key=${key}) AS marked`)
  if (state.marked) return false
  if (!dryRun) repo.writes.push({ query: insert('appConfig', { key, value_json: 'true', updated_at: now }), expected: 1 })
  return !state.populated
}

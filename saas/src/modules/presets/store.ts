import { sql } from 'drizzle-orm'
import type { ModuleStore } from '../../platform/module.ts'
import { presetRoutes } from './platform/preset-routes.ts'

export default {
  name: 'presets',
  mediaPaths: ['/api/presets'],
  async closeAccount(q, userId) {
    const [presets] = await q.repo.rows(
      sql`SELECT COUNT(*) AS n FROM style_presets WHERE user_id=${userId}`,
    )
    if (Number(presets?.n ?? 0)) {
      q.repo.writes.push({
        query: sql`DELETE FROM style_presets WHERE user_id=${userId}`,
        expected: Number(presets.n),
      })
    }
    const [assets] = await q.repo.rows(
      sql`SELECT COUNT(*) AS n FROM preset_assets WHERE user_id=${userId}`,
    )
    if (Number(assets?.n ?? 0)) {
      q.repo.writes.push({
        query: sql`DELETE FROM preset_assets WHERE user_id=${userId}`,
        expected: Number(assets.n),
      })
    }
  },
  route(http) {
    if (http.path === '/api/presets' || http.path.startsWith('/api/presets/')) {
      return presetRoutes(http)
    }
    return Promise.resolve(undefined)
  },
} satisfies ModuleStore

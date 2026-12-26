import { sql } from 'drizzle-orm'
import type { ShowcaseItem } from './domain/model.ts'
import type { Filter } from '../../domain/query.ts'
import type { Repo } from '../../platform/db/repo.ts'
import { likePattern, list, type SearchModule } from '../../platform/db/search-types.ts'

export async function showcase(repo: Repo, { query, limit = 12, offset = 0 }: Filter) {
  const where = sql`WHERE status='approved'`
  if (query) {
    const pattern = likePattern(query)
    where.append(sql` AND (lower(title) LIKE ${pattern} ESCAPE '!' OR lower(body) LIKE ${pattern} ESCAPE '!')`)
  }
  const [count] = await repo.rows(sql`SELECT COUNT(*) AS n FROM submissions ${where}`)
  const items = await repo.list<ShowcaseItem>('submissions',
    sql`${where} ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`, sql`id,title,url,body,cover,created_at`)
  return { total: Number(count.n), items }
}

export default {
  lists: {
    'submission.list': () => list('submissions',
      sql`id,user_id,order_id,title,body,url,status,review_note,review_version,cover,created_at`,
      ['id', 'user_id', 'title', 'url', 'body'], { account: 'email' }),
  },
  history: { submissions: { source: mine => sql`FROM submissions ${mine}` } },
} satisfies SearchModule

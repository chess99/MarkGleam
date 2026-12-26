import { sql } from 'drizzle-orm'
import { decode, type Repo } from '../../platform/db/repo.ts'
import type { Row } from '../../platform/db/runtime.ts'
import { list, type SearchModule } from '../../platform/db/search-types.ts'

const postFields = sql`id,slug,title,category,created_at,updated_at`
const summary = sql`${postFields},substr(body,1,350) AS excerpt,(SELECT r.cover FROM post_works w
  JOIN post_revisions r ON r.post_id=w.id AND r.seq=w.published WHERE w.id=posts.id) AS cover`
function summarize(row: Row): Row {
  const text = String(row.excerpt).replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim()
  const chars = Array.from(text)
  const out: Row = { ...decode(row), excerpt: chars.slice(0, 135).join('') + (chars.length > 135 ? '…' : '') }
  if (out.cover == null) delete out.cover
  return out
}

export async function article(repo: Repo, slug: string) {
  const [post] = await repo.rows(sql`SELECT ${postFields},body,(SELECT r.cover FROM post_works w
    JOIN post_revisions r ON r.post_id=w.id AND r.seq=w.published WHERE w.id=posts.id) AS cover FROM posts WHERE slug=${slug}`)
  if (!post) return
  const same = post.category == null ? sql`category IS NULL` : sql`category=${post.category}`
  const related = await repo.rows(sql`SELECT ${summary} FROM posts WHERE ${same} AND id<>${post.id}
    ORDER BY updated_at DESC,id DESC LIMIT 3`)
  return { ...decode(post), related: related.map(summarize) }
}

export default {
  lists: {
    'post.list': ({ filter }) => list('posts', summary, ['slug', 'title', 'body', 'category'], {
      where: filter.category ? sql`category=${filter.category}` : undefined,
      order: sql`updated_at DESC, id DESC`,
      decode: summarize,
      async categories(repo) {
        const rows = await repo.rows(sql`SELECT DISTINCT category FROM posts
          WHERE category IS NOT NULL AND category<>'' ORDER BY category`)
        return rows.map(row => String(row.category))
      },
    }),
  },
} satisfies SearchModule

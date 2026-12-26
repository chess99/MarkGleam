import { sql } from 'drizzle-orm'
import queries, { article } from './search.ts'
import { check } from '../../platform/model.ts'
import { readOnly } from '../../platform/db/repo.ts'
import { search } from '../../platform/db/search.ts'
import { readPresentation } from '../../platform/site-presentation.ts'
import { HttpError } from '../../platform/storage.ts'
import { editorial } from './platform/editorial.ts'
import type { ModuleStore } from '../../platform/module.ts'
import { prepare, persist } from './platform/publication.ts'

export default {
  name: 'content',
  search: queries,
  prepare, persist,
  async publicPaths(store, site) {
    if (!site.journalVisible) return []
    const posts = await readOnly(store, repo => repo.list<{ slug: string }>('posts', sql`ORDER BY slug`, sql`slug`))
    return posts.map(post => '/blog/' + encodeURIComponent(post.slug))
  },
  mediaPaths: ['/api/editorial','/api/blog-images'],
  async route({ path, store, req, files, url }) {
    if (req.method === 'GET' && path === '/api/posts') {
      check((await readPresentation(store)).journalVisible,'Not found',404)
      const params = url.searchParams
      const query = params.get('query')?.trim(), category = params.get('category')?.trim()
      const limit = Number(params.get('limit') ?? 25), offset = Number(params.get('offset') ?? 0)
      check(!query || query.length <= 254, '搜索词过长')
      check(!category || category.length <= 40, '分类过长')
      check(Number.isSafeInteger(limit) && limit > 0 && limit <= 100 && Number.isSafeInteger(offset) && offset >= 0,
        '分页参数无效')
      return Response.json(await readOnly(store, repo => search(repo, 'post.list', { query, category, limit, offset }), { global: true }))
    }
    if (req.method === 'GET' && path.startsWith('/api/posts/')) {
      check((await readPresentation(store)).journalVisible,'Not found',404)
      let slug: string
      try { slug = decodeURIComponent(path.slice('/api/posts/'.length)) }
      catch { throw new HttpError(400, '文章路径无效') }
      check(slug && slug.length <= 120, '文章不存在', 404)
      const post = await readOnly(store, repo => article(repo, slug), { global: true })
      check(post, '文章不存在', 404)
      return Response.json(post)
    }
    if (path === '/api/editorial' || path.startsWith('/api/editorial/') || path.startsWith('/api/blog-images/'))
      return editorial(store, req, files)
  },
} satisfies ModuleStore

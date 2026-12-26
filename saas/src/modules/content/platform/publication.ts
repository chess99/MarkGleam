import { sql } from 'drizzle-orm'
import type { Selection } from '../../../platform/db/select.ts'
import type { Article } from '../domain/model.ts'
import { check, type Input } from '../../../platform/model.ts'
import { work as findWork, saveRevision, archiveRevision } from './editorial.ts'

export async function prepare(q: Selection, name: string, input: Input, actor: string) {
  if (name === 'post.get') {
    const [post] = await q.repo.list<Article>('posts', sql`WHERE slug=${String(input.slug)}`,
      sql`posts.*, (SELECT w.version FROM post_works w WHERE w.id=posts.id AND w.published=w.head) AS version,
        (SELECT r.cover FROM post_works w JOIN post_revisions r ON r.post_id=w.id AND r.seq=w.published
          WHERE w.id=posts.id) AS cover`)
    q.s.domain.article = post
    return
  }
  if (name !== 'post.publish' && name !== 'post.remove') return
  await q.repo.window?.global()
  const id = String(input.id ?? ''), slug = String(input.slug ?? '').trim().toLowerCase()
  const [work] = await q.repo.rows(sql`SELECT w.*, r.title, r.body, r.category, r.cover
    FROM post_works w JOIN post_revisions r ON w.id=r.post_id AND w.head=r.seq
    WHERE w.id=${id} OR w.slug=${slug}`)
  if (!work) {
    check(!id, '文章不存在', 404)
    check(input.version === undefined, '新文章不能指定旧版本', 409)
    return
  }
  check(work.user_id === actor || q.s.users.some(u => u.id === actor && u.role === 'admin'), '文章不存在', 404)
  check(work.id === id && (name === 'post.remove' || work.slug === slug),'此路径已被使用',409)
  check(input.version === Number(work.version),'文章版本已变化，请重新打开编辑器',409)
  q.s.domain.article = {
    id, version: Number(work.version), slug: String(work.slug), title: String(work.title), body: String(work.body),
    cover: work.cover ? String(work.cover) : undefined,
    category: work.category ? String(work.category) : undefined, userId: String(work.user_id),
    createdAt: Number(work.created_at), updatedAt: Number(work.updated_at),
  }
}

export async function persist({ s, repo, now }: Selection) {
  const change = s.domain.publication
  if (!change) return
  const { article, archive, editor, version } = change
  const current = version === undefined ? undefined : await findWork(repo, article.id)
  check(version === undefined || current && Number(current.version) === version, '文章版本已变化，请重新打开编辑器',409)
  if (archive) {
    check(current, '文章不存在', 404)
    archiveRevision(repo, article.id, current, now)
  } else {
    await saveRevision(repo, article.id, current, editor, article, now, true)
  }
}

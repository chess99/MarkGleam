import { failure } from '../../../contracts/messages.ts'
import { check, log, owned, requireItem } from "../../../domain/model.ts"
import { int, operation, str } from "../../../domain/operation.ts"

const id = str(), version = int(Number.MAX_SAFE_INTEGER)
export const posts = [
  operation("admin", "post.publish", "发布或编辑文章", { title: str(200), body: str(50000), slug: str(120) },
    { id, version, category: { ...str(40), minLength: 0 }, cover: { ...str(36), minLength: 0 } }, (s, { user, now }, a) => {
      const slug = a.slug.toLowerCase()
      check(/^[a-z0-9\p{Script=Han}]+(?:-[a-z0-9\p{Script=Han}]+)*$/u.test(slug), failure('error.article.invalidSlug'))
      check(!s.article || s.article.slug !== slug || s.article.id === a.id, failure('error.article.slugTaken'), 409)
      const owner = a.id ? requireItem(s.article?.id === a.id ? s.article : undefined) : owned(user.id, now)
      const cover = a.cover ?? (a.id ? s.article?.cover : undefined)
      const category = a.category ?? (a.id ? s.article?.category : undefined)
      const post = { ...owner, version: (a.version ?? 0) + 1, title: a.title, body: a.body, slug,
        cover: cover || undefined, category: category?.trim().normalize('NFC') || undefined, updatedAt: now }
      s.article = post
      s.publication = { article: post, archive: false, version: a.version, editor: user.id }
      log(s, user.id, now, { kind: 'article.published', resourceId: post.id }, { name: a.title })
      return { id: post.id, version: post.version, ...(post.category && { category: post.category }) }
    }),
  operation("admin", "post.remove", "归档文章", { id, version }, {}, (s, { user, now }, a) => {
    const post = requireItem(s.article?.id === a.id ? s.article : undefined)
    s.publication = { article: post, archive: true, version: a.version, editor: user.id }
    delete s.article
    log(s, user.id, now, { kind: 'article.removed', resourceId: post.id }, { name: post.title })
  }),
  operation("user", "post.get", "读取已发布文章正文", { slug: str(120) }, {}, (s, _ctx, a) => {
    const { userId, ...post } = requireItem(s.article?.slug === a.slug ? s.article : undefined)
    return post
  }, { read: true }),
]

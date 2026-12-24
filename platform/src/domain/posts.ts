import { check, log, owned, requireItem } from "./model.ts"
import { operation, str } from "./operation.ts"

const id = str()
export const posts = [
  operation("admin", "post.publish", "发布或编辑文章", { title: str(200), body: str(50000), slug: str(120) },
    { id, category: { ...str(40), minLength: 0 } }, (s, { user, now }, a) => {
      const slug = a.slug.toLowerCase()
      check(/^[a-z0-9\p{Script=Han}]+(?:-[a-z0-9\p{Script=Han}]+)*$/u.test(slug), "请使用文字、数字和连字符组成文章路径")
      check(!s.posts.some(p => p.slug === slug && p.id !== a.id), "文章路径已存在", 409)
      const owner = a.id ? requireItem(s.posts.find(p => p.id === a.id)) : owned(user.id, now)
      const post = { ...owner, title: a.title, body: a.body, slug, category: a.category?.trim().normalize('NFC') || undefined, updatedAt: now }
      s.posts = [post, ...s.posts.filter(p => p.id !== post.id)]
      log(s, user.id, now, { kind: 'article.published', resourceId: post.id }, `发布文章《${a.title}》`)
      return { id: post.id, ...(post.category && { category: post.category }) }
    }),
  operation("admin", "post.remove", "移除文章", { id }, {}, (s, { user, now }, a) => {
    const post = requireItem(s.posts.find(p => p.id === a.id))
    s.posts = s.posts.filter(p => p !== post)
    log(s, user.id, now, { kind: 'article.removed', resourceId: post.id }, `移除文章《${post.title}》`)
  }),
  operation("user", "post.get", "读取已发布文章正文", { slug: str(120) }, {}, (s, _ctx, a) => {
    const { userId, ...post } = requireItem(s.posts.find(p => p.slug === a.slug))
    return post
  }, { read: true }),
]

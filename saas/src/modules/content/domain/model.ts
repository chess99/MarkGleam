import type { Owned } from '../../../domain/model.ts'

export type Article = Owned & { cover?: string; version?: number; title: string; body: string; slug: string; category?: string; updatedAt: number }

type PublicPost = Pick<Article, 'id' | 'title' | 'slug' | 'category' | 'cover' | 'createdAt' | 'updatedAt'>
type Summary = PublicPost & { excerpt: string }
export type PostsPage = { items: Summary[]; categories: string[]; total: number }
export type ArticleData = PublicPost & { body: string; related: Summary[] }

export type ContentState = {
  article?: Article
  publication?: { article: Article; version?: number; archive: boolean; editor: string }
}

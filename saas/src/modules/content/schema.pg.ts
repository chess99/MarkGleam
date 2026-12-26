// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { table, index, integer, text, uniqueIndex, id, time, created, updated, ownership } from '../../platform/db/columns.pg.ts'
import { users, workspaces } from '../../platform/db/core.pg.ts'

const { user } = ownership(users, workspaces)

export const posts = table('posts', {
  id: id(), userId: user(), slug: text('slug').notNull(), title: text('title').notNull(),
  body: text('body').notNull(), category: text('category'), createdAt: created(), updatedAt: updated(),
}, t => [uniqueIndex('posts_slug').on(t.slug)])
export const postCategories = table('post_categories', {
  id:id(),name:text('name').notNull(),key:text('key').notNull(),createdAt:created(),retiredAt:time('retired_at'),
},t=>[uniqueIndex('post_categories_key').on(t.key)])
export const postWorks = table('post_works', {
  id: id(), userId: user(), slug: text('slug').notNull(), head: integer('head').notNull(),
  published: integer('published'), version: integer('version').notNull(), archivedAt: time('archived_at'),
  createdAt: created(), updatedAt: updated(),
}, t => [uniqueIndex('post_work_slug').on(t.slug), index('post_work_owner').on(t.userId, t.updatedAt)])
export const postRevisions = table('post_revisions', {
  id: id(), postId: text('post_id').notNull().references(() => postWorks.id), seq: integer('seq').notNull(),
  userId: user(), title: text('title').notNull(), body: text('body').notNull(), category: text('category'),
  cover: text('cover'), imagesJson: text('images_json').notNull(), createdAt: created(),
}, t => [uniqueIndex('post_revision_number').on(t.postId,t.seq)])
export const postImages = table('post_images', {
  id: id(), postId: text('post_id').notNull().references(() => postWorks.id), userId: user(),
  size: integer('size').notNull(), digest: text('digest').notNull(), createdAt: created(),
}, t => [index('post_image_library').on(t.postId,t.createdAt)])

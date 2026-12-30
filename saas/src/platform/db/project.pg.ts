// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { sql } from 'drizzle-orm'
import {
  check,
  created,
  index,
  integer,
  ownership,
  table,
  text,
  uniqueIndex,
  updated,
} from './columns.pg.ts'
import { users, workspaces } from './core.pg.ts'

const { owned } = ownership(users, workspaces)

export const presetAssets = table(
  'preset_assets',
  {
    ...owned(),
    kind: text('kind', { enum: ['background', 'avatar'] }).notNull(),
    size: integer('size').notNull(),
    digest: text('digest').notNull(),
    createdAt: created(),
  },
  (t) => [
    check('preset_asset_kind', sql`kind IN ('background','avatar')`),
    check('preset_asset_size', sql`size > 0 AND size <= 1572864`),
    uniqueIndex('preset_assets_user_dedup').on(t.userId, t.kind, t.digest),
    index('preset_assets_owner_created').on(t.userId, t.createdAt),
  ],
)

export const stylePresets = table(
  'style_presets',
  {
    ...owned(),
    name: text('name').notNull(),
    schemaVersion: integer('schema_version').notNull(),
    configJson: text('config_json').notNull(),
    bgAssetId: text('bg_asset_id').references(() => presetAssets.id),
    avatarAssetId: text('avatar_asset_id').references(() => presetAssets.id),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    check('style_preset_version', sql`schema_version >= 1 AND schema_version <= 10`),
    index('style_presets_workspace_updated').on(t.workspaceId, t.updatedAt),
    index('style_presets_owner_updated').on(t.userId, t.updatedAt),
  ],
)

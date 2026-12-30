import { sql } from 'drizzle-orm'
import { access, readOnly, type Repo } from '../../../platform/db/repo.ts'
import { BatchConflict } from '../../../platform/db/runtime.ts'
import type { Selection } from '../../../platform/db/select.ts'
import {
  actor,
  audit,
  digest,
  discardObject,
  fileSession,
  imageResponse,
  jsonInput,
  readImage,
  uid,
} from '../../../platform/media-files.ts'
import { check, throttle } from '../../../platform/model.ts'
import type { HttpContext } from '../../../platform/module.ts'
import { product } from '../../../product.ts'
import { activeMembership } from '../../billing/domain/view.ts'
import { accessRights } from '../../billing/platform/db/selection.ts'
import {
  MAX_ASSETS_PER_USER,
  MAX_AVATAR_BYTES,
  MAX_BG_BYTES,
  MAX_PRESETS_PER_USER,
  MAX_TOTAL_ASSET_BYTES,
  validateCloudPresetConfig,
  validatePresetName,
} from './preset-schema.ts'

async function hasActivePro(selection: Selection, userId: string, workspaceId: string) {
  await accessRights(selection, workspaceId)
  if (selection.s.domain.lifetimeOrder?.status === 'paid') return true
  const member = activeMembership(selection.s.domain, userId, selection.now)
  return member?.planId === product.lifetime?.id && member?.status === 'active'
}

async function orphanCleanup(
  repo: Repo,
  userId: string,
  excludePresetId: string,
  candidates: (string | null | undefined)[],
): Promise<string[]> {
  const unique = [...new Set(candidates.filter((id): id is string => Boolean(id && uid.test(id))))]
  const removed: string[] = []
  for (const assetId of unique) {
    const [ref] = await repo.rows(
      sql`SELECT 1 FROM style_presets WHERE user_id=${userId} AND id<>${excludePresetId}
        AND (bg_asset_id=${assetId} OR avatar_asset_id=${assetId}) LIMIT 1`,
    )
    if (!ref) {
      repo.writes.push({
        query: sql`DELETE FROM preset_assets WHERE id=${assetId} AND user_id=${userId}`,
        expected: 1,
      })
      removed.push(assetId)
    }
  }
  return removed
}

function optionalUid(value: unknown, field: string): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  check(typeof value === 'string' && uid.test(value), `无效标识: ${field}`)
  return value
}

export async function presetRoutes({ store, req, path, url, files }: HttpContext): Promise<Response> {
  const session = await fileSession(req)

  // GET /api/presets
  if (req.method === 'GET' && path === '/api/presets') {
    const payload = await readOnly(
      store,
      async (repo) => {
        const { user, selection } = await actor(repo, store, session)
        const space = await selection.space(user.id)
        const pro = await hasActivePro(selection, user.id, space)
        const rows = await repo.rows(
          sql`SELECT id, name, schema_version, config_json, bg_asset_id, avatar_asset_id, created_at, updated_at
            FROM style_presets WHERE user_id=${user.id} ORDER BY updated_at DESC, id DESC LIMIT ${MAX_PRESETS_PER_USER}`,
        )
        const [stats] = await repo.rows(
          sql`SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM preset_assets WHERE user_id=${user.id}`,
        )
        return {
          pro,
          hasImageStorage: Boolean(files.presets),
          limits: {
            maxPresets: MAX_PRESETS_PER_USER,
            maxAssets: MAX_ASSETS_PER_USER,
            maxTotalBytes: MAX_TOTAL_ASSET_BYTES,
            maxBgBytes: MAX_BG_BYTES,
            maxAvatarBytes: MAX_AVATAR_BYTES,
          },
          usage: {
            presets: rows.length,
            assets: Number(stats?.count ?? 0),
            bytes: Number(stats?.bytes ?? 0),
          },
          items: rows.map((row) => ({
            id: String(row.id),
            name: String(row.name),
            schemaVersion: Number(row.schema_version),
            config: JSON.parse(String(row.config_json)),
            bgAssetId: row.bg_asset_id ? String(row.bg_asset_id) : null,
            avatarAssetId: row.avatar_asset_id ? String(row.avatar_asset_id) : null,
            createdAt: Number(row.created_at),
            updatedAt: Number(row.updated_at),
          })),
        }
      },
      { workspaces: [] },
    )
    return Response.json(payload, { headers: { 'cache-control': 'private, no-store' } })
  }

  // GET /api/presets/assets/:id
  if (req.method === 'GET' && path.startsWith('/api/presets/assets/')) {
    const id = path.slice('/api/presets/assets/'.length)
    check(uid.test(id), '素材不存在', 404)
    const row = await readOnly(
      store,
      async (repo) => {
        const { user } = await actor(repo, store, session)
        return (
          await repo.rows(
            sql`SELECT size, digest FROM preset_assets WHERE id=${id} AND user_id=${user.id}`,
          )
        )[0]
      },
      { workspaces: [] },
    )
    check(row, '素材不存在', 404)
    return imageResponse(files.presets, id, { size: row.size, digest: row.digest })
  }

  // POST /api/presets/assets?kind=background|avatar
  if (req.method === 'POST' && path === '/api/presets/assets') {
    const kind = url.searchParams.get('kind')
    check(kind === 'background' || kind === 'avatar', '素材类型无效', 400)
    check(files.presets, '云端图片存储未配置', 503)

    const pre = await readOnly(
      store,
      async (repo) => {
        const { user, selection } = await actor(repo, store, session)
        const space = await selection.space(user.id)
        const pro = await hasActivePro(selection, user.id, space)
        check(pro, '需要 PRO 会员才能上传云端预设素材', 403)
        return { userId: user.id, space }
      },
      { workspaces: [] },
    )
    await throttle(store, 'preset-asset:' + pre.userId, 10)
    await throttle(store, 'preset-asset-day:' + pre.userId, 60, 86_400_000)

    const bytes = await readImage(req)
    const maxBytes = kind === 'avatar' ? MAX_AVATAR_BYTES : MAX_BG_BYTES
    check(bytes.length > 0 && bytes.length <= maxBytes, '图片体积超出限制', 413)
    const hash = await digest(bytes)

    // Fast path deduplication per user/kind/digest
    const existing = await readOnly(
      store,
      async (repo) =>
        (
          await repo.rows(
            sql`SELECT id, size FROM preset_assets WHERE user_id=${pre.userId} AND kind=${kind} AND digest=${hash}`,
          )
        )[0],
      { workspaces: [] },
    )
    if (existing) {
      return Response.json({
        id: String(existing.id),
        kind,
        size: Number(existing.size),
        deduplicated: true,
      })
    }

    const assetId = crypto.randomUUID()
    await files.presets.put(assetId, bytes)
    let submitted = false
    try {
      const outcome = await access(
        store,
        async (repo) => {
          submitted = false
          const { user, selection } = await actor(repo, store, session)
          check(user.id === pre.userId, '登录状态已变化', 403)
          const space = await selection.space(user.id)
          const pro = await hasActivePro(selection, user.id, space)
          check(pro, '需要 PRO 会员才能上传云端预设素材', 403)

          const [dup] = await repo.rows(
            sql`SELECT id, size FROM preset_assets WHERE user_id=${user.id} AND kind=${kind} AND digest=${hash}`,
          )
          if (dup) {
            submitted = true
            return { id: String(dup.id), size: Number(dup.size), deduplicated: true }
          }

          const [stats] = await repo.rows(
            sql`SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS total FROM preset_assets WHERE user_id=${user.id}`,
          )
          check(Number(stats?.count ?? 0) < MAX_ASSETS_PER_USER, '云端素材数量已达上限', 409)
          check(
            Number(stats?.total ?? 0) + bytes.length <= MAX_TOTAL_ASSET_BYTES,
            '云端素材容量已达上限（15 MB）',
            409,
          )

          repo.writes.push({
            query: sql`INSERT INTO preset_assets (id, workspace_id, user_id, kind, size, digest, created_at)
              VALUES (${assetId}, ${space}, ${user.id}, ${kind}, ${bytes.length}, ${hash}, ${Date.now()})`,
            expected: 1,
          })
          audit(repo, user.id, 'preset.asset', assetId)
          submitted = true
          return { id: assetId, size: bytes.length, deduplicated: false }
        },
        { workspaces: [] },
      )
      if (outcome.deduplicated) await discardObject(files.presets, assetId)
      return Response.json(
        { id: outcome.id, kind, size: outcome.size, deduplicated: outcome.deduplicated },
        { status: outcome.deduplicated ? 200 : 201 },
      )
    } catch (error) {
      if (!submitted || error instanceof BatchConflict) {
        await discardObject(files.presets, assetId)
      }
      throw error
    }
  }

  // POST /api/presets/save
  if (req.method === 'POST' && path === '/api/presets/save') {
    const body = await jsonInput(req)
    const name = validatePresetName(body.name)
    const config = validateCloudPresetConfig(body.config)
    const configJson = JSON.stringify(config)
    const requestedId = optionalUid(body.id, 'id')
    const requestedBg = optionalUid(body.bgAssetId, 'bgAssetId')
    const requestedAvatar = optionalUid(body.avatarAssetId, 'avatarAssetId')

    const userId = await readOnly(
      store,
      async (repo) => (await actor(repo, store, session)).user.id,
      { workspaces: [] },
    )
    await throttle(store, 'preset-write:' + userId, 30)
    await throttle(store, 'preset-write-day:' + userId, 200, 86_400_000)

    const result = await access(
      store,
      async (repo) => {
        const { user, selection } = await actor(repo, store, session)
        check(user.id === userId, '登录状态已变化', 403)
        const space = await selection.space(user.id)
        const pro = await hasActivePro(selection, user.id, space)
        check(pro, '需要 PRO 会员才能保存云端预设', 403)

        if (requestedBg) {
          const [asset] = await repo.rows(
            sql`SELECT 1 FROM preset_assets WHERE id=${requestedBg} AND user_id=${user.id} AND kind='background'`,
          )
          check(asset, '背景图素材不存在或无权使用', 404)
        }
        if (requestedAvatar) {
          const [asset] = await repo.rows(
            sql`SELECT 1 FROM preset_assets WHERE id=${requestedAvatar} AND user_id=${user.id} AND kind='avatar'`,
          )
          check(asset, '头像素材不存在或无权使用', 404)
        }

        const now = Date.now()
        if (requestedId) {
          const [existing] = await repo.rows(
            sql`SELECT bg_asset_id, avatar_asset_id, created_at FROM style_presets
              WHERE id=${requestedId} AND user_id=${user.id}`,
          )
          check(existing, '预设不存在', 404)
          const nextBg = requestedBg === undefined ? (existing.bg_asset_id ? String(existing.bg_asset_id) : null) : requestedBg
          const nextAvatar =
            requestedAvatar === undefined
              ? existing.avatar_asset_id
                ? String(existing.avatar_asset_id)
                : null
              : requestedAvatar
          repo.writes.push({
            query: sql`UPDATE style_presets
              SET name=${name}, schema_version=1, config_json=${configJson},
                  bg_asset_id=${nextBg}, avatar_asset_id=${nextAvatar}, updated_at=${now}
              WHERE id=${requestedId} AND user_id=${user.id}`,
            expected: 1,
          })
          const replaced = [
            existing.bg_asset_id && String(existing.bg_asset_id) !== nextBg ? String(existing.bg_asset_id) : null,
            existing.avatar_asset_id && String(existing.avatar_asset_id) !== nextAvatar ? String(existing.avatar_asset_id) : null,
          ]
          const orphans = await orphanCleanup(repo, user.id, requestedId, replaced)
          audit(repo, user.id, 'preset.save', requestedId)
          return {
            created: false,
            orphans,
            item: {
              id: requestedId,
              name,
              schemaVersion: 1,
              config,
              bgAssetId: nextBg,
              avatarAssetId: nextAvatar,
              createdAt: Number(existing.created_at),
              updatedAt: now,
            },
          }
        }

        const [countRow] = await repo.rows(
          sql`SELECT COUNT(*) AS n FROM style_presets WHERE user_id=${user.id}`,
        )
        check(Number(countRow?.n ?? 0) < MAX_PRESETS_PER_USER, '云端预设数量已达上限（20 套）', 409)
        const id = crypto.randomUUID()
        const bgAssetId = requestedBg ?? null
        const avatarAssetId = requestedAvatar ?? null
        repo.writes.push({
          query: sql`INSERT INTO style_presets (id, workspace_id, user_id, name, schema_version, config_json, bg_asset_id, avatar_asset_id, created_at, updated_at)
            VALUES (${id}, ${space}, ${user.id}, ${name}, 1, ${configJson}, ${bgAssetId}, ${avatarAssetId}, ${now}, ${now})`,
          expected: 1,
        })
        audit(repo, user.id, 'preset.save', id)
        return {
          created: true,
          orphans: [] as string[],
          item: {
            id,
            name,
            schemaVersion: 1,
            config,
            bgAssetId,
            avatarAssetId,
            createdAt: now,
            updatedAt: now,
          },
        }
      },
      { workspaces: [] },
    )
    for (const orphan of result.orphans) await discardObject(files.presets, orphan)
    return Response.json(result.item, { status: result.created ? 201 : 200 })
  }

  // POST /api/presets/delete
  if (req.method === 'POST' && path === '/api/presets/delete') {
    const body = await jsonInput(req)
    check(typeof body.id === 'string' && uid.test(body.id), '预设不存在', 404)
    const presetId = body.id

    const userId = await readOnly(
      store,
      async (repo) => (await actor(repo, store, session)).user.id,
      { workspaces: [] },
    )
    await throttle(store, 'preset-write:' + userId, 30)

    const orphans = await access(
      store,
      async (repo) => {
        const { user } = await actor(repo, store, session)
        check(user.id === userId, '登录状态已变化', 403)
        const [existing] = await repo.rows(
          sql`SELECT bg_asset_id, avatar_asset_id FROM style_presets WHERE id=${presetId} AND user_id=${user.id}`,
        )
        check(existing, '预设不存在', 404)
        repo.writes.push({
          query: sql`DELETE FROM style_presets WHERE id=${presetId} AND user_id=${user.id}`,
          expected: 1,
        })
        const removed = await orphanCleanup(repo, user.id, presetId, [
          existing.bg_asset_id ? String(existing.bg_asset_id) : null,
          existing.avatar_asset_id ? String(existing.avatar_asset_id) : null,
        ])
        audit(repo, user.id, 'preset.delete', presetId)
        return removed
      },
      { workspaces: [] },
    )
    for (const orphan of orphans) await discardObject(files.presets, orphan)
    return Response.json({ ok: true })
  }

  check(false, '接口不存在', 404)
}

import { sql } from 'drizzle-orm'
import { access, readOnly, type Repo } from '../../../platform/db/repo.ts'
import { BatchConflict } from '../../../platform/db/runtime.ts'
import type { Selection } from '../../../platform/db/select.ts'
import {
  actor,
  audit,
  bounded,
  type Bytes,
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
  MAX_CONFIG_BYTES,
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

type Kind = 'background' | 'avatar'
type Upload = { id: string; kind: Kind; bytes: Bytes; hash: string }

async function saveInput(req: Request) {
  const images: { kind: Kind; file: Blob }[] = []
  const type = req.headers.get('content-type') ?? ''
  if (!type.startsWith('multipart/form-data;')) return { body: await jsonInput(req), images }

  const bytes = await bounded(req, MAX_BG_BYTES + MAX_AVATAR_BYTES + MAX_CONFIG_BYTES + 4096)
  const form = await new Response(bytes, { headers: { 'content-type': type } })
    .formData()
    .catch(() => null)
  const payload = form?.get('payload')
  check(form && typeof payload === 'string', '预设内容无效')
  const body = await jsonInput(
    new Request(req.url, {
      method: 'POST',
      body: payload,
      headers: { 'content-type': 'application/json' },
    }),
  )
  for (const kind of ['background', 'avatar'] as const) {
    const file = form.get(kind)
    if (file === null) continue
    check(typeof file !== 'string' && form.getAll(kind).length === 1, '素材类型无效')
    images.push({ kind, file })
  }
  return { body, images }
}

export async function presetRoutes({ store, req, path, files }: HttpContext): Promise<Response> {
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
          ownerId: user.id,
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

  // 配置、背景和头像一次提交。数据库只登记已经被预设引用的素材。
  if (req.method === 'POST' && path === '/api/presets/save') {
    const pre = await readOnly(
      store,
      async (repo) => {
        const { user, selection } = await actor(repo, store, session)
        const space = await selection.space(user.id)
        check(await hasActivePro(selection, user.id, space), '需要 PRO 会员才能保存云端预设', 403)
        return { userId: user.id, space }
      },
      { workspaces: [] },
    )
    const { userId, space } = pre
    await throttle(store, 'preset-write:' + userId, 30)
    await throttle(store, 'preset-write-day:' + userId, 200, 86_400_000)

    const { body, images } = await saveInput(req)
    check(body.ownerId === undefined || body.ownerId === userId, '登录状态已变化', 403)
    const name = validatePresetName(body.name)
    const config = validateCloudPresetConfig(body.config)
    const configJson = JSON.stringify(config)
    const requestedId = optionalUid(body.id, 'id')
    const id = requestedId ?? crypto.randomUUID()
    const uploads: Upload[] = []
    for (const { kind, file } of images) {
      check(files.presets, '云端图片存储未配置', 503)
      await throttle(store, 'preset-asset:' + userId, 10)
      await throttle(store, 'preset-asset-day:' + userId, 60, 86_400_000)
      const max = kind === 'avatar' ? MAX_AVATAR_BYTES : MAX_BG_BYTES
      check(file.size > 0 && file.size <= max, '图片体积超出限制', 413)
      const bytes = await readImage(new Request(req.url, { method: 'POST', body: file }))
      uploads.push({ id: crypto.randomUUID(), kind, bytes, hash: await digest(bytes) })
    }

    // 配额按本次保存后的唯一素材计算。满额时仍可替换自己的旧图。
    async function plan(repo: Repo) {
      const presets =
        await repo.rows(sql`SELECT id, name, bg_asset_id, avatar_asset_id, created_at, updated_at
        FROM style_presets WHERE user_id=${userId}`)
      const current = presets.find((row) => row.id === requestedId)
      if (requestedId) {
        check(current, '预设不存在', 404)
        check(body.updatedAt === Number(current.updated_at), '记录已变化，请重试', 409)
      } else {
        check(presets.length < MAX_PRESETS_PER_USER, '云端预设数量已达上限（20 套）', 409)
      }
      check(!presets.some((row) => row.id !== id && row.name === name), '预设名称已存在', 409)

      const assets = await repo.rows(
        sql`SELECT id, kind, size, digest FROM preset_assets WHERE user_id=${userId}`,
      )
      const additions: Upload[] = []
      function resolve(kind: Kind, requested: unknown) {
        const upload = uploads.find((item) => item.kind === kind)
        if (upload) {
          const match = assets.find((row) => row.kind === kind && row.digest === upload.hash)
          if (match) return String(match.id)
          additions.push(upload)
          return upload.id
        }
        const ref = optionalUid(requested, kind)
        if (!ref) return null
        check(
          assets.some((row) => row.id === ref && row.kind === kind),
          '素材不存在',
          404,
        )
        return ref
      }
      const bgAssetId = resolve('background', body.bgAssetId)
      const avatarAssetId = resolve('avatar', body.avatarAssetId)
      const used = new Set<unknown>([bgAssetId, avatarAssetId])
      for (const row of presets) {
        if (row.id !== id) {
          used.add(row.bg_asset_id)
          used.add(row.avatar_asset_id)
        }
      }
      const kept = assets.filter((row) => used.has(row.id))
      const orphans = assets.filter((row) => !used.has(row.id)).map((row) => String(row.id))
      const bytes =
        kept.reduce((sum, row) => sum + Number(row.size), 0) +
        additions.reduce((sum, item) => sum + item.bytes.length, 0)
      check(kept.length + additions.length <= MAX_ASSETS_PER_USER, '云端素材数量已达上限', 409)
      check(bytes <= MAX_TOTAL_ASSET_BYTES, '云端素材容量已达上限（15 MB）', 409)
      return { current, bgAssetId, avatarAssetId, additions, orphans }
    }

    const scope = { workspaces: [space], queueKey: 'presets:' + userId }
    const staged: string[] = []
    let submitted = false
    try {
      if (uploads.length) {
        const { additions } = await readOnly(store, plan, scope)
        for (const file of additions) {
          staged.push(file.id)
          await files.presets!.put(file.id, file.bytes)
        }
      }
      const result = await access(
        store,
        async (repo) => {
          submitted = false
          const { user, selection } = await actor(repo, store, session)
          check(user.id === userId && (await selection.space(user.id)) === space, '登录状态已变化', 403)
          check(await hasActivePro(selection, userId, space), '需要 PRO 会员才能保存云端预设', 403)
          const { current, bgAssetId, avatarAssetId, additions, orphans } = await plan(repo)
          const now = Math.max(Date.now(), Number(current?.updated_at ?? 0) + 1)
          for (const file of additions) {
            check(staged.includes(file.id), '记录已变化，请重试', 409)
            repo.writes.push({
              query: sql`INSERT INTO preset_assets (id, workspace_id, user_id, kind, size, digest, created_at)
              VALUES (${file.id}, ${space}, ${userId}, ${file.kind}, ${file.bytes.length}, ${file.hash}, ${now})`,
              expected: 1,
            })
            audit(repo, userId, 'preset.asset', file.id)
          }
          repo.writes.push({
            query: current
              ? sql`UPDATE style_presets SET name=${name}, schema_version=1, config_json=${configJson},
                  bg_asset_id=${bgAssetId}, avatar_asset_id=${avatarAssetId}, updated_at=${now}
                WHERE id=${id} AND user_id=${userId} AND updated_at=${Number(current.updated_at)}`
              : sql`INSERT INTO style_presets (id, workspace_id, user_id, name, schema_version, config_json, bg_asset_id, avatar_asset_id, created_at, updated_at)
                VALUES (${id}, ${space}, ${userId}, ${name}, 1, ${configJson}, ${bgAssetId}, ${avatarAssetId}, ${now}, ${now})`,
            expected: 1,
          })
          for (const orphan of orphans) {
            repo.writes.push({
              query: sql`DELETE FROM preset_assets WHERE id=${orphan} AND user_id=${userId}`,
              expected: 1,
            })
          }
          audit(repo, userId, 'preset.save', id)
          submitted = true
          return {
            unused: [...orphans, ...staged.filter((key) => key !== bgAssetId && key !== avatarAssetId)],
            item: {
              id,
              name,
              schemaVersion: 1,
              config,
              bgAssetId,
              avatarAssetId,
              createdAt: Number(current?.created_at ?? now),
              updatedAt: now,
            },
          }
        },
        scope,
      )
      for (const key of result.unused) await discardObject(files.presets, key)
      return Response.json(result.item, { status: requestedId ? 200 : 201 })
    } catch (error) {
      // 连接中断且无法确定数据库是否提交时，保留可能已被引用的对象。
      if (!submitted || error instanceof BatchConflict) {
        for (const key of staged) await discardObject(files.presets, key)
      }
      throw error
    }
  }

  // POST /api/presets/delete
  if (req.method === 'POST' && path === '/api/presets/delete') {
    const body = await jsonInput(req)
    check(typeof body.id === 'string' && uid.test(body.id), '预设不存在', 404)
    const presetId = body.id

    const userId = await readOnly(store, async (repo) => (await actor(repo, store, session)).user.id, {
      workspaces: [],
    })
    await throttle(store, 'preset-write:' + userId, 30)
    await throttle(store, 'preset-write-day:' + userId, 200, 86_400_000)

    const orphans = await access(
      store,
      async (repo) => {
        const { user } = await actor(repo, store, session)
        check(user.id === userId, '登录状态已变化', 403)
        const [existing] = await repo.rows(
          sql`SELECT bg_asset_id, avatar_asset_id, updated_at FROM style_presets WHERE id=${presetId} AND user_id=${user.id}`,
        )
        check(existing, '预设不存在', 404)
        check(body.updatedAt === Number(existing.updated_at), '记录已变化，请重试', 409)
        repo.writes.push({
          query: sql`DELETE FROM style_presets WHERE id=${presetId} AND user_id=${user.id} AND updated_at=${Number(existing.updated_at)}`,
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

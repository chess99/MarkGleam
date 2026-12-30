import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { createApi } from '../../saas/src/platform/api.ts'
import { backup, restore, verify } from '../../saas/src/platform/backup.ts'
import { sqliteStore } from '../../saas/src/platform/local.ts'
import type { ObjectStore, Bytes } from '../../saas/src/platform/media-files.ts'
import product from '../../saas/src/product.json' with { type: 'json' }

import { deflateSync } from 'node:zlib'

function crc32(buf: Uint8Array) {
  let c = 0xffffffff
  for (const byte of buf) {
    c ^= byte
    for (let i = 0; i < 8; i += 1) c = (c & 1 ? 0xedb88320 : 0) ^ (c >>> 1)
  }
  return (c ^ 0xffffffff) >>> 0
}
function pngChunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}
// Minimal valid 1x1 RGB PNG (8-bit, non-interlaced, verified CRCs)
const VALID_PNG = (() => {
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = new Uint8Array(13)
  new DataView(ihdr.buffer).setUint32(0, 1)
  new DataView(ihdr.buffer).setUint32(4, 1)
  ihdr[8] = 8
  ihdr[9] = 2
  const idat = new Uint8Array(deflateSync(Uint8Array.from([0, 255, 0, 0])))
  const c1 = pngChunk('IHDR', ihdr)
  const c2 = pngChunk('IDAT', idat)
  const c3 = pngChunk('IEND', new Uint8Array(0))
  const full = new Uint8Array(sig.length + c1.length + c2.length + c3.length)
  let off = 0
  for (const part of [sig, c1, c2, c3]) {
    full.set(part, off)
    off += part.length
  }
  return full
})()

function makeMemoryStore() {
  const objects = new Map<string, Uint8Array>()
  const store: ObjectStore = {
    async put(id: string, bytes: Bytes) {
      objects.set(id, new Uint8Array(bytes))
    },
    async get(id: string) {
      const value = objects.get(id)
      return value ? value.slice().buffer : null
    },
    async delete(id: string) {
      objects.delete(id)
    },
  }
  return { store, objects }
}

function sampleConfig(overrides: Record<string, unknown> = {}) {
  return {
    themeId: 'editorial',
    canvas: {
      preset: 'wechat',
      width: 900,
      minHeight: 383,
      paddingX: 48,
      paddingY: 48,
      fontSize: 28,
      lineHeight: 1.75,
      cornerRadius: 16,
      transparent: false,
      shadow: true,
      backgroundColor: '#fbf9f4',
      gradient: 4,
      backdropFrame: true,
      framePadding: 48,
      cardSurface: 'glass',
      grain: 'paper',
    },
    signature: {
      style: 'minimal',
      tone: 'solid',
      custom: true,
      name: 'Studio',
      handle: '@studio',
    },
    export: {
      format: 'png',
      removeWatermark: false,
      scale: 2,
      quality: 0.92,
      pdfSize: 'a4',
      pdfOrientation: 'portrait',
      pdfMargin: 12,
      pdfPageNumbers: true,
      splitHeight: 4096,
      splitMode: 'compact',
    },
    ...overrides,
  }
}

async function setup(t: TestContext) {
  const db = await sqliteStore(':memory:', 'sandbox', 'migrate')
  t.after(() => db.close())
  const origin = 'http://127.0.0.1:9877'
  const mem = makeMemoryStore()
  const api = createApi(
    db,
    {
      TENON_SANDBOX: 'true',
      BETTER_AUTH_SECRET: randomUUID() + randomUUID(),
    },
    { files: { presets: mem.store } },
  )

  const makeClient = () => {
    let cookie = ''
    const request = async (
      path: string,
      opts: {
        method?: string
        body?: object | Uint8Array
        contentType?: string
        origin?: string
        auth?: string
      } = {},
    ) => {
      const isBinary = opts.body instanceof Uint8Array
      const form = opts.body instanceof FormData
      const res = await api(
        new Request(origin + '/api/' + path, {
          method: opts.method ?? (opts.body ? 'POST' : 'GET'),
          body: opts.body
            ? isBinary || form
              ? (opts.body as BodyInit)
              : JSON.stringify(opts.body)
            : undefined,
          headers: {
            origin: opts.origin ?? origin,
            ...(cookie ? { cookie } : {}),
            ...(opts.auth ? { authorization: opts.auth } : {}),
            ...(opts.body && !form
              ? { 'content-type': opts.contentType ?? (isBinary ? 'image/png' : 'application/json') }
              : {}),
            'idempotency-key': randomUUID(),
          },
        }),
      )
      const session = res.headers
        .getSetCookie()
        .find((v) => v.includes('better-auth.session_token='))
      if (session) cookie = session.split(';')[0]
      return res
    }
    return { request }
  }

  const admin = makeClient()
  const userA = makeClient()
  const userB = makeClient()
  const pwd = randomUUID()
  await admin.request('auth/register', { body: { name: 'Admin', email: 'admin@example.invalid', password: pwd } })
  const aReg = await (await userA.request('auth/register', { body: { name: 'A', email: 'a@example.invalid', password: pwd } })).json()
  const bReg = await (await userB.request('auth/register', { body: { name: 'B', email: 'b@example.invalid', password: pwd } })).json()

  // Grant PRO via redeem code to userA and userB
  const code = (
    await (
      await admin.request('actions/redeem.create', {
        body: { planId: product.lifetime.id, memberDays: 30, days: 3, limit: 2 },
      })
    ).json()
  ).code

  return { db, mem, origin, admin, userA, userB, aId: aReg.user.id, bId: bReg.user.id, code, makeClient }
}

function withImages(payload: object, bg?: Uint8Array, avatar?: Uint8Array, mime = 'image/png') {
  const form = new FormData()
  form.set('payload', JSON.stringify(payload))
  if (bg) form.set('background', new Blob([bg.slice()], { type: mime }), 'bg')
  if (avatar) form.set('avatar', new Blob([avatar.slice()], { type: 'image/png' }), 'avatar')
  return form
}

test('presets auth, isolation, validation, dedup, quota, revocation, delete & backup', async (t) => {
  const { db, mem, admin, userA, userB, aId, code, makeClient } = await setup(t)
  const guest = makeClient()

  // 1. Guest & Free & Cross-origin & Bearer checks
  assert.equal((await guest.request('presets')).status, 401)
  assert.equal((await userA.request('presets')).status, 200)
  assert.equal((await userA.request('presets/save', { body: { name: 'Free', config: sampleConfig() } })).status, 403)
  assert.equal((await userA.request('presets/save', { body: withImages({name: 'Image', config: sampleConfig()}, VALID_PNG) })).status, 403)
  assert.equal((await userA.request('presets/save', { body: { name: 'X', config: sampleConfig() }, origin: 'https://evil.invalid' })).status, 403)
  assert.equal((await userA.request('presets', { auth: 'Bearer fake-token' })).status, 403)

  // Activate PRO for userA & userB
  assert.equal((await userA.request('actions/credits.redeem', { body: { code } })).status, 200)
  assert.equal((await userB.request('actions/credits.redeem', { body: { code } })).status, 200)

  // 2. Anti-injection & strict schema validation
  assert.equal((await userB.request('presets/save', { body: { name: 'Bad', config: sampleConfig({ themeId: 'xss' }) } })).status, 400)
  assert.equal((await userB.request('presets/save', { body: { name: 'Bad', config: { ...sampleConfig(), canvas: { ...sampleConfig().canvas, backgroundColor: 'red;position:fixed' } } } })).status, 400)
  assert.equal((await userB.request('presets/save', { body: withImages({name: 'SVG', config: sampleConfig()}, new TextEncoder().encode('<svg/>'), undefined, 'image/svg+xml') })).status, 415)
  assert.equal((await userB.request('presets/save', { body: withImages({name: 'Large', config: sampleConfig()}, VALID_PNG, new Uint8Array(270_000)) })).status, 413)

  // Strips forbidden fields like customCss / markdown / __proto__
  const savedRes = await userA.request('presets/save', {
    body: {
      name: '  WeChat\x07 Cover  ',
      config: {
        ...sampleConfig(),
        customCss: 'body{display:none}',
        markdown: '# secret',
      },
    },
  })
  assert.equal(savedRes.status, 201)
  const saved = await savedRes.json()
  assert.equal(saved.name, 'WeChat Cover')
  assert.equal('customCss' in saved.config, false)
  assert.equal('markdown' in saved.config, false)

  // 3. 同一账号共享素材。拒绝跳过预设直接上传，或以旧版本覆盖其他设备的新内容。
  assert.equal(mem.objects.size, 0)
  assert.equal((await userA.request('presets/assets?kind=background', { body: VALID_PNG })).status, 404)
  const body = { id: saved.id, updatedAt: saved.updatedAt, name: saved.name, config: sampleConfig() }
  const linked = await userA.request('presets/save', { body: withImages(body, VALID_PNG) })
  assert.equal(linked.status, 200)
  const first = await linked.json()
  const asset1 = { id: first.bgAssetId }
  assert.equal(mem.objects.size, 1)
  assert.equal((await userA.request('presets/save', { body })).status, 409)
  assert.equal((await userA.request('presets/delete', { body })).status, 409)
  const duplicate = await userA.request('presets/save', {
    body: withImages({ name: 'Copy', config: sampleConfig() }, VALID_PNG),
  })
  assert.equal(duplicate.status, 201)
  const copy = await duplicate.json()
  assert.equal(copy.bgAssetId, asset1.id)
  assert.equal((await userA.request('presets/delete', { body: copy })).status, 200)
  assert.equal(mem.objects.size, 1)

  const imgRes = await userA.request(`presets/assets/${asset1.id}`)
  assert.equal(imgRes.status, 200)
  assert.equal(imgRes.headers.get('content-type'), 'image/png')
  assert.equal(imgRes.headers.get('x-content-type-options'), 'nosniff')
  assert.match(imgRes.headers.get('content-security-policy') ?? '', /default-src 'none'; sandbox/)

  // 4. Cross-user isolation: userB cannot read/overwrite/delete/link userA's preset or asset
  assert.equal((await userB.request(`presets/assets/${asset1.id}`)).status, 404)
  assert.equal((await userB.request('presets/save', { body: { name: 'Steal', config: sampleConfig(), bgAssetId: asset1.id } })).status, 404)
  assert.equal((await userB.request('presets/save', { body: { id: saved.id, name: 'Hijack', config: sampleConfig() } })).status, 404)
  assert.equal((await userB.request('presets/delete', { body: { id: saved.id } })).status, 404)

  // 5. 20-preset cap
  for (let i = 1; i < 20; i += 1) {
    const res = await userA.request('presets/save', { body: { name: `Preset ${i}`, config: sampleConfig() } })
    assert.equal(res.status, 201)
  }
  assert.equal((await userA.request('presets/save', { body: { name: 'Overflow', config: sampleConfig() } })).status, 409)

  assert.equal((await userA.request('presets/save', {
    body: withImages({ name: 'Full', config: sampleConfig() }, undefined, VALID_PNG),
  })).status, 409)
  assert.equal(mem.objects.size, 1)

  // 6. Encrypted backup & restore preserves style_presets & preset_assets
  const bytes = await backup(db, 'test-backup-password-12345')
  const decoded = verify(bytes, 'test-backup-password-12345')
  assert.equal(decoded.tables.style_presets.length, 20)
  assert.equal(decoded.tables.preset_assets.length, 1)
  const restoredDb = await sqliteStore(':memory:', 'sandbox', 'migrate')
  t.after(() => restoredDb.close())
  await restore(restoredDb, decoded, true)

  // 7. Revoke PRO -> userA can still read & delete, cannot create/upload
  assert.equal((await admin.request('actions/redeem.revoke', { body: { code, userId: aId } })).status, 200)
  assert.equal((await userA.request('presets/save', { body: { id: saved.id, name: 'Nope', config: sampleConfig() } })).status, 403)
  assert.equal((await userA.request('presets/save', { body: withImages({name: 'Image', config: sampleConfig()}, VALID_PNG) })).status, 403)
  assert.equal((await userA.request('presets')).status, 200)

  // Delete linked preset -> orphan asset is garbage collected from DB & ObjectStore
  assert.equal((await userA.request('presets/delete', { body: first })).status, 200)
  assert.equal(mem.objects.size, 0)
  assert.equal((await userA.request(`presets/assets/${asset1.id}`)).status, 404)

  // 8. Account deletion cleans up remaining presets and assets
  assert.equal((await userB.request('presets/save', { body: withImages({ name: 'Cover', config: sampleConfig() }, VALID_PNG) })).status, 201)
  assert.equal(mem.objects.size, 1)
  assert.equal((await userB.request('auth/delete', { body: { email: 'b@example.invalid' } })).status, 200)
  assert.equal(mem.objects.size, 0)
})

test('云端保存中断不占用配额，替换预设回收最后一处引用', async (t) => {
  const { userA, bId, mem, code } = await setup(t)
  await userA.request('actions/credits.redeem', { body: { code } })
  const payload = { name: 'Studio', config: sampleConfig() }
  const put = mem.store.put
  let writes = 0
  mem.store.put = async (key, data) => {
    if (++writes === 2) throw new Error('storage unavailable')
    await put(key, data)
  }
  const save = (body: object) => userA.request('presets/save', { body })
  assert.equal((await save(withImages({ ...payload, ownerId: bId }, VALID_PNG))).status, 403)
  assert.equal((await save(withImages(payload, VALID_PNG, VALID_PNG))).status, 500)
  assert.equal(mem.objects.size, 0)
  assert.deepEqual((await (await userA.request('presets')).json()).usage, { presets: 0, assets: 0, bytes: 0 })
  mem.store.put = put
  const preset = await (await save(withImages(payload, VALID_PNG, VALID_PNG))).json()
  assert.equal(mem.objects.size, 2)
  assert.equal((await save(withImages({ ...payload, id: preset.id, updatedAt: preset.updatedAt }, VALID_PNG))).status, 200)
  assert.deepEqual([...mem.objects.keys()], [preset.bgAssetId])
})

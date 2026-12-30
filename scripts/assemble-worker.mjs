import product from '../saas/src/product.json' with { type: 'json' }
import assert from 'node:assert/strict'
import { appendFile, cp, readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const target = resolve(root, 'saas/.output-worker')
const configFile = resolve(target, 'server/wrangler.json')
const config = JSON.parse(await readFile(configFile, 'utf8'))
assert.equal(config.name, 'markgleam')
assert.equal(config.assets.directory, '../public')
assert.equal(config.d1_databases.length, 1)
const [db] = config.d1_databases
assert.equal(db.binding, 'DB')
assert.equal(db.database_name, 'markgleam-saas')
const dbId = process.env.MARKGLEAM_D1_ID
if (dbId) {
  assert.match(dbId, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i)
  assert.notEqual(dbId, '00000000-0000-0000-0000-000000000000')
  db.database_id = dbId
}
db.migrations_dir = '../../migrations'
const presetBucket = process.env.MARKGLEAM_PRESET_BUCKET
if (presetBucket) {
  assert.match(presetBucket, /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
  config.r2_buckets = [
    ...(config.r2_buckets ?? []).filter(bucket => bucket.binding !== 'PRESET_FILES'),
    { binding: 'PRESET_FILES', bucket_name: presetBucket },
  ]
}
config.assets.html_handling = 'auto-trailing-slash'
config.assets.run_worker_first = [
  ...product.externalApp.home,
  ...product.externalApp.pricing,
].flatMap((path) => (path === '/' ? [path] : [path.slice(0, -1), path]))
await writeFile(configFile, JSON.stringify(config, null, 2) + '\n')
for (const entry of await readdir(resolve(root, 'dist'))) {
  if (entry === '.vite') continue
  await cp(resolve(root, 'dist', entry), resolve(target, 'public', entry), {
    recursive: true,
    errorOnExist: true,
    force: false,
  })
}
await appendFile(
  resolve(target, 'public/_headers'),
  '\n/editor-assets/*\n  cache-control: public, max-age=31536000, immutable\n',
)
// 发布到浏览器的 WebP 编码器和字体随资源保留许可。
for (const [source, name] of [
  ['node_modules/@jsquash/webp/LICENSE', 'jsquash-webp'],
  ['node_modules/@jsquash/webp/codec/LICENSE.codec.md', 'libwebp'],
  ['node_modules/wasm-feature-detect/LICENSE', 'wasm-feature-detect'],
  ['saas/LICENSE', 'tenonbox'],
  ['saas/NOTICE', 'tenonbox-notice'],
])
  await cp(resolve(root, source), resolve(target, 'public/licenses', name + '.txt'))
console.log('MarkGleam Worker ready in saas/.output-worker')

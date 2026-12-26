import assert from 'node:assert/strict'
import { appendFile, cp, readFile, writeFile } from 'node:fs/promises'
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
config.assets.html_handling = 'auto-trailing-slash'
await writeFile(configFile, JSON.stringify(config, null, 2) + '\n')
await cp(resolve(root, 'dist'), resolve(target, 'public'), {
  recursive: true,
  errorOnExist: true,
  force: false,
})
await appendFile(
  resolve(target, 'public/_headers'),
  '\n/editor-assets/*\n  cache-control: public, max-age=31536000, immutable\n',
)
console.log('MarkGleam Worker ready in saas/.output-worker')

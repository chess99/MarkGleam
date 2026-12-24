// TenonBox 已生成 Nitro Worker。发布目录同时包含工具的静态页面和账户服务的静态资源。
import { cp, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const output = resolve('platform/.output-worker')
const server = output + '/server'
const configFile = server + '/wrangler.json'
const config = JSON.parse(await readFile(configFile, 'utf8'))
if (
  config.main !== 'index.mjs' ||
  config.assets?.binding !== 'ASSETS' ||
  config.d1_databases?.[0]?.binding !== 'DB'
)
  throw Error('TenonBox Worker 入口或绑定已变更，请核对装配脚本')
const db = process.env.MARKGLEAM_D1_ID
if (db && !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(db))
  throw Error('MARKGLEAM_D1_ID 格式错误')
config.name = 'markgleam'
config.main = 'app.mjs'
config.d1_databases[0].database_name = 'markgleam'
if (db) config.d1_databases[0].database_id = db
config.assets.run_worker_first = [
  '/pricing',
  '/pricing/*',
  '/en/pricing',
  '/en/pricing/*',
  '/ja/pricing',
  '/ja/pricing/*',
]
await cp('dist', output + '/public', {
  recursive: true,
  force: false,
  errorOnExist: true,
  filter: (path) => path !== 'dist/CNAME',
})
await cp('scripts/entry.mjs', server + '/app.mjs')
await writeFile(configFile, JSON.stringify(config, null, 2) + '\n')
console.log('MarkGleam · ' + configFile)

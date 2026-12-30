import { configuredFiles } from './media-s3.ts'
import { resumeTasks } from './jobs.ts'
import { canFlush, flush } from './outbox.ts'
import { createApi, isolated, withFileChecks, type Settings } from './api.ts'

import { imageMime, uid, type ObjectStore } from './media-files.ts'
import type { D1Database, R2Bucket } from '@cloudflare/workers-types'
import { syncOwner } from './identity/owner.ts'
import { reconcileModules } from './db/reconcile.ts'
import { maintain } from './db/select.ts'
import { withHyperdrive, scopedHyperdrive, deferInScope } from './db/hyperdrive.ts'
import { connectD1 } from './db/runtime.ts'

export type Bindings = Settings & { DB?: D1Database; HYPERDRIVE?: { connectionString: string }; JOURNAL_FILES?:R2Bucket; TICKET_FILES?:R2Bucket; PRESET_FILES?:R2Bucket }
function bucket(binding:R2Bucket|undefined, prefix:string):ObjectStore|undefined {
  if(!binding)return
  function key(id:string) {
    if (!uid.test(id)) throw new Error('Invalid object ID')
    return prefix + '/' + id
  }
  return {
    async put(id,bytes){await binding.put(key(id),bytes,{httpMetadata:{contentType:imageMime(bytes)}})},
    async get(id){const file=await binding.get(key(id));return file?file.arrayBuffer():null},
    async delete(id){await binding.delete(key(id))},
  }
}
const databases = new WeakMap<D1Database, ReturnType<typeof connectD1>>()
function database(env: Bindings) {
  if (env.HYPERDRIVE && env.DB) throw new Error('D1 与 Hyperdrive 绑定不可同时启用')
  if (env.HYPERDRIVE) return scopedHyperdrive(env.HYPERDRIVE, env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production')
  if (!env.DB) throw new Error('缺少数据库绑定 DB 或 HYPERDRIVE')
  const binding = env.DB
  let db = databases.get(binding)
  if (!db) {
    db = connectD1(env.DB, env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production')
      .catch(error => { databases.delete(binding); throw error })
    databases.set(env.DB, db)
  }
  return db
}
type Cf = {env: Bindings; context?: {waitUntil(task: Promise<void>): void}}
function cloud(request: Request) { return (request as Request & {runtime?: {cloudflare?: Cf}}).runtime?.cloudflare }
// Workers 前面的共享缓存可能忽略 Vary: Cookie。仅显式配置旁路规则后允许缓存。
export const shareHtml = (request: Request) => cloud(request)?.env.TENON_SHARED_HTML === 'true'

export async function requestScope(request: Request, run: () => Response | Promise<Response>) {
  const cf = cloud(request)
  return cf?.env.HYPERDRIVE ? withHyperdrive(run, request.signal, cf.context?.waitUntil.bind(cf.context)) : run()
}
export async function scheduled(env: Bindings) {
  const job = async () => {
    const db = isolated(await database(env), env)
    if (db.mode !== (env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production')) throw new Error('数据库环境不匹配')
    if (db.mode === 'production' && env.ADMIN_EMAIL) await syncOwner(db, env.ADMIN_EMAIL)
    if (env.TENON_RECONCILE === 'true') await reconcileModules(db, { batchSize: 100 })
    await maintain(db)
    await Promise.allSettled([resumeTasks(db, env), canFlush(env) ? flush(db, env) : Promise.resolve()]).then(results => {
      const failed = results.find(r => r.status === 'rejected')
      if (failed) throw failed.reason
    })
  }
  if (env.HYPERDRIVE) await withHyperdrive(job)
  else await job()
}

export async function runtime(request: Request) {
  const cf = cloud(request)
  const env = cf?.env
  if (!cf || !env) throw new Error('缺少 Workers 运行环境')
  const store = await database(env)
  const files = configuredFiles(env, store.mode, {
    blog:bucket(env.JOURNAL_FILES,store.mode+'/journal'),
    tickets:bucket(env.TICKET_FILES,store.mode+'/tickets'),
    avatars:bucket(env.TICKET_FILES,store.mode+'/avatars'),
    presets:bucket(env.PRESET_FILES ?? env.TICKET_FILES,store.mode+'/presets'),
  })
  const handle = createApi(store, env, { defer: cf.context ? task => cf.context!.waitUntil(deferInScope(task)) : undefined, files })
  return { store, settings: withFileChecks(env, files), handle, address: request.headers.get('CF-Connecting-IP') || 'unknown' }
}

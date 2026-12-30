import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

const server = resolve('saas/.output-worker/server')
const config = JSON.parse(readFileSync(join(server, 'wrangler.json'), 'utf8'))
const modules = [
  config.main,
  ...readdirSync(server, { recursive: true }).filter(
    (file) => file !== config.main && file.endsWith('.mjs'),
  ),
].map((file) => ({
  type: 'ESModule',
  path: join(server, file),
  contents: readFileSync(join(server, file), 'utf8'),
}))

// 与实际发布使用同一 Worker 和静态目录。所有数据库与网络出口在测试内显式指定。
export async function openWorker({ port, bindings, data = undefined, outboundService = undefined }) {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      ...(port && { port }),
      cf: false,
      modulesRoot: server,
      modules,
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      assets: {
        binding: config.assets.binding,
        run_worker_first: config.assets.run_worker_first,
        directory: resolve(server, config.assets.directory),
        routerConfig: { has_user_worker: true },
        assetConfig: { html_handling: config.assets.html_handling },
      },
      bindings,
      d1Databases: { DB: 'markgleam-test' },
      r2Buckets: { PRESET_FILES: 'markgleam-presets-test' },
      ...(data && { resourcePersistencePath: data }),
      outboundService:
        outboundService ?? (() => new Response('External requests disabled', { status: 503 })),
    }),
  )
  try {
    await mf.ready
    return mf
  } catch (error) {
    await mf.dispose()
    throw error
  }
}

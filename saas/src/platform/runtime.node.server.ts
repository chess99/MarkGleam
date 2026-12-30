import { configuredFiles } from './media-s3.ts'
import { startTaskTimer } from './jobs.ts'
import { maintain } from './db/select.ts'
import { createApi, isolated, withFileChecks, type Settings } from './api.ts'
import { localFiles } from './media-files.node.ts'
import { localStore, dataDirectory } from './local.ts'
import { canFlush, flush } from './outbox.ts'
import type { RelationalDb } from './storage.ts'

export const settings: Settings = {
  ...process.env,
  TENON_SANDBOX: process.env.TENON_SANDBOX ?? String(process.env.NODE_ENV === 'development'),
}

type Instance = { settings: Settings; store: RelationalDb; handle: ReturnType<typeof createApi> }
const cache = globalThis as typeof globalThis & { tenonboxRuntime?: Promise<Instance> }

// Nitro 在 Node 启动时初始化；路由和定时任务共用连接，构建不触及应用数据。
async function start() {
  const environment = { ...process.env, TENON_SANDBOX: settings.TENON_SANDBOX }
  const store = await localStore(environment)
  startTaskTimer(isolated(store, settings), settings)
  setInterval(() => {
    void maintain(store).catch(() => console.error('过期记录清理失败'))
  }, 60_000).unref()
  if (canFlush(settings)) {
    setInterval(() => {
      void flush(isolated(store, settings), settings).catch(() => console.error('通知任务暂时无法执行'))
    }, 15000).unref()
  }
  const files = configuredFiles(settings,store.mode,localFiles(dataDirectory(environment),store.mode))
  return { store, settings: withFileChecks(settings, files), handle: createApi(store, settings, { defer: task => { void task }, files }) }
}
export function instance() {
  return cache.tenonboxRuntime ??= start().catch(error => { delete cache.tenonboxRuntime; throw error })
}


export const shareHtml = (_request: Request) => process.env.TENON_SHARED_HTML !== 'false'

export async function runtime(request: Request) {
  const node = (request as Request & { runtime?: {node?: {req?: {socket?: {remoteAddress?: string}}}} }).runtime?.node
  const address = (process.env.TENON_TRUST_PROXY === 'true' && request.headers.get('x-real-ip')) || node?.req?.socket?.remoteAddress || 'node'
  return { ...await instance(), address }
}

// Node owns a process-wide store; request lifetimes are a Worker concern.
export const requestScope = (_request: Request, run: () => Response | Promise<Response>) => run()

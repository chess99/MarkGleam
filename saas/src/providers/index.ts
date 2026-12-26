import { product } from '../product.ts'
import { HttpError } from '../platform/storage.ts'
import ai from '../modules/ai/config.ts'
import billing from '../modules/billing/config.ts'
import type { Mutate, ProviderCapabilities, ProviderEnv, ProviderModule } from './types.ts'
export type { ProviderEnv } from './types.ts'

const providerModules: [string, ProviderModule][] = [['ai', ai], ['billing', billing]]

export function activeProviders() {
  return providerModules.filter(([id]) => product.features.includes(id)).map(([, module]) => module)
}

export function providers(env: ProviderEnv): ProviderCapabilities {
  const result: ProviderCapabilities = { payments: [], settlementChannels: [], recurringPlans: [], oneTimePlans: [],
    models: [], chatModels: [], images: false, imageProviders: [], replicate: [], cnyPrices: {}, stripeAuto: false }
  for (const module of activeProviders()) Object.assign(result, module.describe(env))
  return result
}

export function providerRoute(path: string) {
  for (const [name, handler] of providerModules) {
    const policy = handler.route(path)
    if (policy) return { name, handler, ...policy }
  }
}

export async function provider(req: Request, env: ProviderEnv, mutate: Mutate, ip = 'unknown',
                               route = providerRoute(new URL(req.url).pathname)): Promise<Response> {
  const path = new URL(req.url).pathname
  if (!route || !product.features.includes(route.name)) throw new HttpError(404, '接口不存在')
  const { handler } = route
  try {
    const raw = await req.text()
    if (raw.length > 256 * 1024) throw new HttpError(413, '请求体过大')
    return await handler.handle(path, req, raw, env, mutate, ip)
  } catch (error) {
    handler.onError?.(path, error)
    if (error instanceof HttpError || error instanceof Error && "status" in error) throw error
    if (error instanceof SyntaxError) throw new HttpError(400, "无效的 JSON 数据")
    throw new HttpError(502, "外部服务暂时不可用")
  }
}

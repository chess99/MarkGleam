import { hasStorage } from './providers/storage.ts'
import type { ProviderModule, ProviderEnv } from '../../providers/types.ts'

// 公开字段只含明确的模型 ID；客户端不得指定服务地址、密钥或价格。
export function queueModel(provider: 'fal' | 'kie', env: ProviderEnv) {
  const id = provider === 'fal' ? env.FAL_IMAGE_MODEL ?? 'fal-ai/flux/schnell' : env.KIE_IMAGE_MODEL ?? 'google/nano-banana'
  return id.length <= 100 && /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*){1,3}$/.test(id) ? id : undefined
}
export function chatModels(env: ProviderEnv): string[] {
  const list = (provider: string, raw: string | undefined, fallback: string) =>
    [...new Set((raw ?? fallback).split(",").map(id => id.trim()).filter(id => /^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,119}$/.test(id)))].slice(0,16).map(id => provider + ":" + id)
  return [...(env.OPENAI_API_KEY ? list("openai",env.OPENAI_CHAT_MODELS,env.OPENAI_MODEL ?? "gpt-4.1-mini") : []),
    ...(env.GEMINI_API_KEY ? list("gemini",env.GEMINI_CHAT_MODELS,env.GEMINI_MODEL ?? "gemini-2.5-flash") : [])]
}
export function isOpenRouter(env: ProviderEnv) {
  return !!env.OPENAI_BASE_URL && URL.canParse(env.OPENAI_BASE_URL) &&
    new URL(env.OPENAI_BASE_URL).hostname === "openrouter.ai"
}

export function modelConfig(env: ProviderEnv) {
  const models: string[] = [], replicate: string[] = [], imageProviders: string[] = []
  if (env.OPENAI_API_KEY) models.push("openai")
  if (env.GEMINI_API_KEY) models.push("gemini")
  const storage = hasStorage(env)
  const images = Boolean(env.OPENAI_API_KEY && storage && !isOpenRouter(env))

  if (storage && env.REPLICATE_API_TOKEN) {
    if (env.REPLICATE_IMAGE_VERSION) replicate.push("image")
    if (env.REPLICATE_MUSIC_VERSION) replicate.push("music")
    if (env.REPLICATE_VIDEO_VERSION) replicate.push("video")
  }

  if (images) imageProviders.push("openai")
  if (replicate.includes("image")) imageProviders.push("replicate")
  if (storage && env.FAL_KEY && queueModel("fal",env)) imageProviders.push("fal")
  if (storage && env.KIE_API_KEY && queueModel("kie",env)) imageProviders.push("kie")
  return { models, chatModels: chatModels(env), images, imageProviders, replicate }
}

// 仅共享模块加载，不缓存请求、凭据或模型结果。
let loaded: Promise<typeof import('./providers.ts')> | undefined
function implementation() {
  return loaded ??= import('./providers.ts').catch(error => { loaded = undefined; throw error })
}

export default {
  describe: modelConfig,
  route: path => path === '/api/ai/run' ? {auth:'browser'} : undefined,
  async prepare(...args) { return (await implementation()).prepare(...args) },
  async handle(...args) { return (await implementation()).handle(...args) },
  async resume(...args) { return (await implementation()).resume(...args) },
  async health(...args) { return (await implementation()).health(...args) },
} satisfies ProviderModule

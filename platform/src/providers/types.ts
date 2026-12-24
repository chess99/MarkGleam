import { product } from '../product.ts'
import { hasStorage } from "./storage.ts" // @only ai
import type { Context, DomainState } from "../domain/index.ts"
export type Target = (
  | { taskId: unknown }
  | { orderId: unknown; settlement?: boolean; invoiceId?: string; stripeId?: string }
  | { reference: string } | { sessionId: string } | { checkoutKey: string }
  | { subscription: true } | { stripeId: string }
) & { refundAudit?: "check" | "submit" | "record" }
export type Mutate = <T>(fn: (state: DomainState, ctx: Context) => T, target: Target) => Promise<T>
export type ProviderEnv = Partial<Record<
  "FAL_IMAGE_MODEL" | "KIE_IMAGE_MODEL" | "APP_URL" | "FAL_KEY" | "KIE_API_KEY" | "OPENAI_API_KEY" | "OPENAI_MODEL" | "OPENAI_IMAGE_MODEL" | "OPENAI_BASE_URL" |
  "OPENAI_CHAT_MODELS" | "GEMINI_CHAT_MODELS" | "GEMINI_API_KEY" | "GEMINI_MODEL" | "STRIPE_SECRET_KEY" | "STRIPE_WEBHOOK_SECRET" | "STRIPE_AUTO_RENEW" |
  "CREEM_API_KEY" | "CREEM_WEBHOOK_SECRET" | "CREEM_RECURRING_PRODUCTS" | "PAYPAL_CLIENT_ID" | "PAYPAL_CLIENT_SECRET" |
  "PAYPAL_WEBHOOK_ID" | "PAYMENT_TEST_MODE" | "IMAGE_PUT_URL" | "IMAGE_WRITE_TOKEN" |
  "IMAGE_PUBLIC_URL" | "CREEM_PRODUCTS" | "S3_ENDPOINT" | "S3_REGION" | "S3_BUCKET" |
  "S3_ACCESS_KEY_ID" | "S3_SECRET_ACCESS_KEY" | "S3_PUBLIC_URL" | "S3_SESSION_TOKEN" |
  "REPLICATE_API_TOKEN" | "REPLICATE_IMAGE_VERSION" | "REPLICATE_MUSIC_VERSION" |
  "REPLICATE_VIDEO_VERSION" | "CNY_PRICES" | "ALIPAY_APP_ID" | "ALIPAY_SELLER_ID" |
  "ALIPAY_PRIVATE_KEY" | "ALIPAY_PUBLIC_KEY" | "WECHAT_APP_ID" | "WECHAT_MCH_ID" |
  "WECHAT_PRIVATE_KEY" | "WECHAT_CERT_SERIAL" | "WECHAT_PUBLIC_KEY_ID" |
  "WECHAT_PUBLIC_KEY" | "WECHAT_API_V3_KEY" | "WECHAT_TRUSTED_PROXY_IP", string>>

// @module billing
export function creemOneTime(env:ProviderEnv){ return productMap(env.CREEM_PRODUCTS) }
export function creemRecurring(env:ProviderEnv){ return productMap(env.CREEM_RECURRING_PRODUCTS) }
function productMap(raw?:string): Record<string,string> {
  try {
    const map = JSON.parse(raw ?? '{}')
    if (!map || Array.isArray(map) || typeof map !== 'object') return {}
    return Object.fromEntries(Object.entries(map).filter(([plan,id]) => /^[a-z][a-z0-9-]{0,31}$/.test(plan) &&
      typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id))) as Record<string,string>
  } catch { return {} }
}
function prices(raw?: string) {
  const result: Record<string, number> = {}
  if (!raw) return result
  try {
    const price = JSON.parse(raw)
    for (const plan of ["spark", "studio-month", "studio-year", "submission"]) {
      const value = price?.[plan]
      if (Number.isSafeInteger(value) && value >= 1 && value <= 100_000_000) result[plan] = value
    }
  } catch { return {} }
  return result
}
// @end

// @module ai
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
// @end

export function providers(env: ProviderEnv) {
  const payments: string[] = []
  const models: string[] = []
  const replicate: string[] = []
  const imageProviders: string[] = []
  let images = false
  let recurringPlans: string[] = [], oneTimePlans:string[]=[]
  let cnyPrices: Record<string, number> = {}
  // @module ai
  if (env.OPENAI_API_KEY) models.push("openai")
  if (env.GEMINI_API_KEY) models.push("gemini")
  // @end
  // @module billing
  if (env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET) payments.push("stripe")
  if (env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_WEBHOOK_ID) payments.push("paypal")
  recurringPlans = Object.keys(creemRecurring(env))
  oneTimePlans=Object.keys(creemOneTime(env))
  if (env.CREEM_API_KEY && env.CREEM_WEBHOOK_SECRET && (oneTimePlans.length || recurringPlans.length) &&
    (env.PAYMENT_TEST_MODE==='true' || !env.CREEM_API_KEY.startsWith('creem_test_'))) payments.push("creem")
  cnyPrices = prices(env.CNY_PRICES)
  if (Object.keys(cnyPrices).length && env.PAYMENT_TEST_MODE !== "true" && env.APP_URL?.startsWith("https://")) {
    if (env.ALIPAY_APP_ID && env.ALIPAY_SELLER_ID && env.ALIPAY_PRIVATE_KEY && env.ALIPAY_PUBLIC_KEY)
      payments.push("alipay")
    if (env.WECHAT_APP_ID && env.WECHAT_MCH_ID && env.WECHAT_PRIVATE_KEY && env.WECHAT_CERT_SERIAL &&
      env.WECHAT_PUBLIC_KEY_ID && env.WECHAT_PUBLIC_KEY && env.WECHAT_API_V3_KEY?.length === 32)
      payments.push("wechat")
  }
  // @end
  // @module ai
  const storage = hasStorage(env)
  images = Boolean(env.OPENAI_API_KEY && storage && !isOpenRouter(env))

  if (storage && env.REPLICATE_API_TOKEN) {
    if (env.REPLICATE_IMAGE_VERSION) replicate.push("image")
    if (env.REPLICATE_MUSIC_VERSION) replicate.push("music")
    if (env.REPLICATE_VIDEO_VERSION) replicate.push("video")
  }

  if (images) imageProviders.push("openai")
  if (replicate.includes("image")) imageProviders.push("replicate")
  if (storage && env.FAL_KEY && queueModel("fal",env)) imageProviders.push("fal")
  if (storage && env.KIE_API_KEY && queueModel("kie",env)) imageProviders.push("kie")
  // @end
  const allowed = product.paymentChannels
  return { payments: allowed ? payments.filter(key => allowed.includes(key)) : payments, recurringPlans, oneTimePlans, models,
    chatModels: chatModels(env), // @only ai
    images, imageProviders, replicate, cnyPrices, stripeAuto: env.STRIPE_AUTO_RENEW === "true" }
}

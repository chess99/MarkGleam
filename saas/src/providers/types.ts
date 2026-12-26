import type { Selection } from '../platform/db/select.ts'
import type { Settings, SelectedRecords } from '../platform/model.ts'
import type { RelationalDb } from '../platform/storage.ts'
import type { Repo } from '../platform/db/repo.ts'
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
  "WECHAT_PUBLIC_KEY" | "WECHAT_API_V3_KEY" | "WECHAT_TRUSTED_PROXY_IP", string>> & {
  resultStorage?: {
    put(file: string, bytes: Uint8Array<ArrayBuffer>, mime: string): Promise<void>
    get(file: string): Promise<Response>
    publicUrl?: string
  }
}

export type ProviderCapabilities = {
  payments: string[]
  settlementChannels: string[]
  recurringPlans: string[]
  oneTimePlans: string[]
  cnyPrices: Record<string, number>
  stripeAuto: boolean
  models: string[]
  chatModels: string[]
  images: boolean
  imageProviders: string[]
  replicate: string[]
}
// 只有明确登记的签名回调允许没有浏览器会话。默认禁止沙盒调用外部服务。
export type ProviderPolicy = { auth: 'browser' | 'admin' | 'webhook'; local?: boolean }
export type ProviderAudit = (s: SelectedRecords, actor: string) => void
export interface ProviderModule {
  describe(env: ProviderEnv): Partial<ProviderCapabilities>
  route(path: string): ProviderPolicy | undefined
  prepare(q: Selection, userId: string | undefined, target: Target): Promise<void | ProviderAudit>
  handle(path: string, request: Request, raw: string, env: ProviderEnv, mutate: Mutate, ip: string): Promise<Response>
  onError?(path: string, error: unknown): void
  resume?(db: RelationalDb, deployment: Settings): Promise<void>
  health?(repo: Repo, now: number, queues: Record<string, number>, alerts: string[]): Promise<void>
}

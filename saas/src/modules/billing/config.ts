import { product } from '../../product.ts'
import { DomainError } from '../../contracts/messages.ts'
import { HttpError } from '../../platform/storage.ts'
import type { ProviderEnv, ProviderModule } from '../../providers/types.ts'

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
    if (!price || Array.isArray(price) || typeof price !== 'object') return result
    for (const plan of Object.keys(price)) {
      if (plan.length > 32 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(plan) || Object.hasOwn(Object.prototype, plan)) continue
      const value = price[plan]
      if (Number.isSafeInteger(value) && value >= 1 && value <= 100_000_000) result[plan] = value
    }
  } catch { return {} }
  return result
}

export function paymentConfig(env: ProviderEnv, allowed: readonly string[] | undefined = product.paymentChannels) {
  const payments: string[] = []
  if (env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET) payments.push("stripe")
  if (env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_WEBHOOK_ID) payments.push("paypal")
  const recurringPlans = Object.keys(creemRecurring(env))
  const oneTimePlans = Object.keys(creemOneTime(env))
  if (env.CREEM_API_KEY && env.CREEM_WEBHOOK_SECRET &&
    (env.PAYMENT_TEST_MODE==='true' || !env.CREEM_API_KEY.startsWith('creem_test_'))) payments.push("creem")
  const cnyPrices = prices(env.CNY_PRICES)
  // 显式部署值优先，空映射可以关闭公开配置中的人民币报价。
  if (env.CNY_PRICES === undefined && product.lifetime?.cnyPrice)
    cnyPrices[product.lifetime.id] = product.lifetime.cnyPrice
  if (env.PAYMENT_TEST_MODE !== "true" && env.APP_URL?.startsWith("https://")) {
    if (env.ALIPAY_APP_ID && env.ALIPAY_SELLER_ID && env.ALIPAY_PRIVATE_KEY && env.ALIPAY_PUBLIC_KEY)
      payments.push("alipay")
    if (env.WECHAT_APP_ID && env.WECHAT_MCH_ID && env.WECHAT_PRIVATE_KEY && env.WECHAT_CERT_SERIAL &&
      env.WECHAT_PUBLIC_KEY_ID && env.WECHAT_PUBLIC_KEY && env.WECHAT_API_V3_KEY?.length === 32)
      payments.push("wechat")
  }
  // 商品映射与前台渠道仅约束新会话。对账、退款和迟到的通知继续用原商户凭证。
  const checkout = payments.filter(key =>
    (!allowed || allowed.includes(key)) && (key !== 'creem' || oneTimePlans.length + recurringPlans.length > 0))
  return { payments: checkout, settlementChannels: payments, recurringPlans, oneTimePlans, cnyPrices,
    stripeAuto: env.STRIPE_AUTO_RENEW === 'true' }
}

// 仅共享模块加载，不缓存请求、凭据或模型结果。
let loaded: Promise<typeof import('./providers.ts')> | undefined
function implementation() {
  return loaded ??= import('./providers.ts').catch(error => { loaded = undefined; throw error })
}

export default {
  describe: paymentConfig,
  route(path) {
    if (path === '/api/payments/cancel') return {auth:'browser', local:true}
    if (path === '/api/payments/status' || /^\/api\/payments\/(stripe|creem)\/cancel$/.test(path)) return {auth:'browser'}
    const match = /^\/api\/payments\/(stripe|creem|paypal|alipay|wechat)\/(session|refund|webhook)$/.exec(path)
    if (!match) return
    return {auth:match[2] === 'webhook' ? 'webhook' : match[2] === 'refund' ? 'admin' : 'browser'}
  },
  async prepare(...args) { return (await implementation()).prepare(...args) },
  async handle(...args) { return (await implementation()).handle(...args) },
  onError(path, error) {
    const route = /^\/api\/payments\/(?:(stripe|creem|paypal|alipay|wechat)\/)?(status|refund|cancel|session|webhook)$/.exec(path)
    if (route) {
      const status = error instanceof HttpError || error instanceof DomainError ? error.status : error instanceof SyntaxError ? 400 : 502
      const gateway = error instanceof HttpError && "upstreamStatus" in error && "provider" in error ? error : null
      // 只记录受控分类。签名原文、商户凭据、用户信息和上游返回体都不进入日志。
      const reason = gateway ? "gateway" : error instanceof SyntaxError ? "json" :
        error instanceof HttpError && /签名|验签|解密/.test(error.message) ? "signature" :
        status === 409 ? "conflict" : status >= 500 ? "provider" : "request"
      if (status >= 500 || route[2] === "webhook") console.error(JSON.stringify({
        event: "payment_failed", provider: gateway?.provider ?? route[1], action: route[2],
        requestId: crypto.randomUUID(), status, reason, upstreamStatus: gateway?.upstreamStatus,
      }))
    }
  },
} satisfies ProviderModule

import { product, publicPath } from '../../../product.ts'
import { HttpError } from '../../../platform/storage.ts'
import { https, object, postResponse } from '../../../providers/http.ts'

export function gatewayError(provider: "alipay" | "wechat" | "stripe", upstreamStatus: number) {
  return Object.assign(new HttpError(502, "支付渠道请求失败，请稍后重试"), { provider, upstreamStatus })
}

export function checkoutReturn(site: string, order: { id: string; planId: string }, locale: unknown,
                               config: Pick<typeof product, 'lifetime' | 'externalApp'> = product) {
  const fallback = locale === 'zh' ? '/zh/settings/payments' : '/settings/payments'
  const pricing = config.lifetime?.id === order.planId ? config.externalApp?.pricing : undefined
  const page = pricing?.[locale === 'ja' ? 2 : locale === 'zh' ? 0 : 1] ?? pricing?.[1]
  if (page !== undefined && !publicPath(page)) throw new HttpError(500, '请检查认证与应用的站点地址')
  const path = page ?? fallback
  const url = https(new URL(path, site).href)
  url.searchParams.set('checkout', order.id)
  return url.href
}

export async function stripePost(url: string, headers: Record<string, string>, body: URLSearchParams) {
  const response = await postResponse(url, headers, body)
  if (!response.ok) throw gatewayError('stripe', response.status)
  return object(await response.json())
}

export async function verify(secret: string, payload: string, signature: string) {
  if (!/^[a-fA-F0-9]{64}$/.test(signature)) return false
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["verify"])
  const bytes = Uint8Array.from(signature.match(/../g)!, s => parseInt(s, 16))
  return crypto.subtle.verify("HMAC", key, bytes, encoder.encode(payload))
}

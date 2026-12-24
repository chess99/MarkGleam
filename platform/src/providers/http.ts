import { HttpError } from "../platform/storage.ts"

export function gatewayError(provider: "alipay" | "wechat" | "stripe", upstreamStatus: number) {
  return Object.assign(new HttpError(502, "支付渠道请求失败，请稍后重试"), { provider, upstreamStatus })
}

export function ensure(value: unknown, message = "服务商响应无效", status = 502): asserts value {
  if (!value) throw new HttpError(status, message)
}
export function object(value: unknown): Record<string, unknown> {
  ensure(value && typeof value === "object" && !Array.isArray(value))
  return value as Record<string, unknown>
}
export function string(value: unknown): string {
  ensure(typeof value === "string" && value.length > 0)
  return value
}
export function first(value: unknown) {
  ensure(Array.isArray(value) && value.length > 0)
  return object(value[0])
}
export function https(value: unknown) {
  const url = new URL(string(value))
  ensure(url.protocol === "https:" && !url.username && !url.password)
  return url
}
export async function post(url: string, headers: Record<string, string>, body: unknown, timeout = 15000) {
  const form = body instanceof URLSearchParams
  const response = await fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(timeout),
    headers: { "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json", ...headers },
    body: form ? body : JSON.stringify(body),
  })
  if (!response.ok && url.startsWith("https://api.stripe.com/")) throw gatewayError("stripe", response.status)
  ensure(response.ok, "服务商请求失败，请核对配置或稍后再试")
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

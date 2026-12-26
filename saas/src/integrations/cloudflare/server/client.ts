import { HttpError } from '../../../platform/storage.ts'

export type Row = Record<string, unknown>
export const row = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
export const identifier = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{32}$/i.test(value)
export const validCloudflareToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[!-~]{8,8192}$/.test(value)
export const validCloudflareId = identifier

export function requireInput(condition: unknown): asserts condition {
  if (!condition) throw new HttpError(400, 'Cloudflare 资源参数无效')
}
export function requireResult(condition: unknown): asserts condition {
  if (!condition) throw new HttpError(502, '无法核实 Cloudflare 返回的资源信息')
}

// 只有 Cloudflare 集成的固定路由可携带授权令牌，不接受外部 URL、重定向或服务商返回的下一页链接。
export async function request(token: string, path: string, init: RequestInit) {
  requireInput(validCloudflareToken(token))
  const headers = new Headers(init.headers)
  headers.set('Authorization', 'Bearer ' + token)
  try {
    return await fetch('https://api.cloudflare.com/client/v4' + path, {
      ...init,
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(init.body instanceof Uint8Array ? 30_000 : 10_000),
    })
  } catch {
    throw new HttpError(502, '无法连接 Cloudflare，请稍后重试')
  }
}

export async function api(token: string, path: string, body?: Row) {
  const response = await request(
    token,
    path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { method: 'GET' },
  )
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 401 || response.status === 403)
      throw new HttpError(403, 'Cloudflare 授权失效或权限不足，请检查权限并重新连接')
    if (response.status === 429) throw new HttpError(429, 'Cloudflare 请求过于频繁，请稍后重试')
    if (response.status === 409 && path.endsWith('/r2/buckets'))
      throw new HttpError(409, 'R2 存储桶已存在，请选择已有存储桶或更换名称')
    throw new HttpError(502, 'Cloudflare 请求未完成，请检查服务配置')
  }
  const data: unknown = await response.json().catch(() => null)
  requireResult(row(data) && data.success === true && data.result != null)
  return data
}

type Email = {
  from: string | { name: string; address: string }
  to: string
  subject: string
  text: string
  html: string
  reply_to?: string
}

export async function sendCloudflareEmail(token: string, accountId: string, email: Email): Promise<boolean> {
  requireInput(identifier(accountId))
  const { result } = await api(token, '/accounts/' + accountId + '/email/sending/send', email)
  if (!row(result)) return false
  const includes = (list: unknown) =>
    Array.isArray(list) &&
    list.some((address) => typeof address === 'string' && address.toLowerCase() === email.to.toLowerCase())
  // 200 也可能是永久退信或收件人被抑制，不能使旧链接或验证码失效。
  return (
    !includes(result.permanent_bounces) &&
    !includes(result.suppressed_recipients) &&
    (includes(result.delivered) || includes(result.queued))
  )
}

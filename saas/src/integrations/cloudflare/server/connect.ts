import { configuredOrigin } from '../../../contracts/site-origin.ts'
import { check, object, type Settings } from '../../../platform/model.ts'
import { open, seal, type Sealed } from '../../../platform/credential-seal.ts'
import { read, write } from '../../../platform/db/select.ts'
import { HttpError, type RelationalDb } from '../../../platform/storage.ts'
import type { CredentialVault } from '../../../platform/settings.ts'
import { storage, type Bucket } from './storage.ts'

export type Service = 'email' | 'r2'
export type ConnectionKey = 'cf:email' | 'cf:r2' | 'pending:email' | 'pending:r2'
export type Access = { token: string; refresh?: string; expires?: number; client?: string; leaseUntil?: number }
export type Connection = {
  version: string
  method: 'manual' | 'oauth' | 'broker'
  createdAt: number
  access: Access
} & ({ service: 'email'; accountId: string; from: string } | { service: 'r2'; location: Bucket })
export type Pending = {
  binding: string
  state: string
  locale: 'zh' | 'en'
  expires: number
  prior?: string
  method: 'oauth' | 'broker'
  issuer: string
  verifier: string
  access?: Access
}

const dash = 'https://dash.cloudflare.com/oauth2/'
const valid = (v: unknown): v is string => typeof v === 'string' && /^[!-~]{8,8192}$/.test(v)
export function authorization(env: Settings, service: Service) {
  if (env.CLOUDFLARE_OAUTH_CLIENT_ID) {
    const client = env.CLOUDFLARE_OAUTH_CLIENT_ID
    const method =
      env.CLOUDFLARE_OAUTH_AUTH_METHOD ?? (env.CLOUDFLARE_OAUTH_CLIENT_SECRET ? 'client_secret_basic' : 'none')
    const scopes =
      service === 'email'
        ? (env.CLOUDFLARE_EMAIL_SCOPES ?? 'account-settings.read zone.read email-sending.read email-sending.write')
        : (env.CLOUDFLARE_R2_SCOPES ?? 'account-settings.read workers-r2.read workers-r2.write')
    if (
      !valid(client) ||
      !['client_secret_basic', 'client_secret_post', 'none'].includes(method) ||
      (method !== 'none' && !valid(env.CLOUDFLARE_OAUTH_CLIENT_SECRET)) ||
      !/^[\w.: -]{1,512}$/.test(scopes)
    )
      return
    return {
      method: 'oauth' as const,
      issuer: client,
      client,
      auth: method,
      scopes: [...new Set([...scopes.trim().split(/\s+/), 'offline_access'])].join(' '),
    }
  }
  const address = env.TENON_CLOUDFLARE_CONNECT_URL
  if (!address || !/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,63}\/?$/i.test(address) || !URL.canParse(address)) return
  return { method: 'broker' as const, issuer: new URL(address).origin }
}
export const callback = (env: Settings, service: Service) =>
  configuredOrigin(env) + '/api/admin/cloudflare-' + service + '/callback'

export async function redirectTo(env: Settings, service: Service, flow: Pending, brand: string) {
  const config = authorization(env, service)
  check(config, '请先配置 Cloudflare OAuth 客户端或授权服务', 503)
  const destination = new URL(
    config.method === 'oauth' ? dash + 'auth' : config.issuer + '/api/connect/cloudflare/start',
  )
  const query = destination.searchParams
  query.set('state', flow.state)
  query.set('redirect_uri', callback(env, service))
  if (config.method === 'oauth') {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(flow.verifier))
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '')
    query.set('response_type', 'code')
    query.set('client_id', config.client)
    query.set('scope', config.scopes)
    query.set('code_challenge_method', 'S256')
    query.set('code_challenge', challenge)
  } else {
    if (service === 'r2') query.set('service', 'r2')
    query.set('app_name', brand)
    query.set('locale', flow.locale)
    query.set('domain', new URL(configuredOrigin(env)!).hostname.replace(/^www\./, ''))
  }
  return destination.href
}
async function post(url: string, headers: Record<string, string>, body: URLSearchParams | string) {
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers,
    body,
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw Error('Authorization failed')
  }
  const value: unknown = await response.json()
  check(object(value), 'Cloudflare 授权失败，请重新连接', 502)
  return value
}
function tokenRequest(env: Settings, service: Service, input: Record<string, string>) {
  const config = authorization(env, service)
  check(config?.method === 'oauth', '请先配置 Cloudflare OAuth 客户端或授权服务', 503)
  const body = new URLSearchParams(input)
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
  if (config.auth === 'client_secret_basic')
    headers.Authorization = 'Basic ' + btoa(config.client + ':' + env.CLOUDFLARE_OAUTH_CLIENT_SECRET)
  else {
    body.set('client_id', config.client)
    if (config.auth === 'client_secret_post') body.set('client_secret', env.CLOUDFLARE_OAUTH_CLIENT_SECRET!)
  }
  return { body, headers }
}
async function token(env: Settings, service: Service, input: Record<string, string>): Promise<Access> {
  const { body, headers } = tokenRequest(env, service, input)
  const data = await post(dash + 'token', headers, body)
  const life = Number(data.expires_in),
    refresh = data.refresh_token ?? input.refresh_token
  check(
    valid(data.access_token) &&
      valid(refresh) &&
      Number.isSafeInteger(life) &&
      life > 60 &&
      (!data.token_type || String(data.token_type).toLowerCase() === 'bearer'),
    'Cloudflare 授权失败，请重新连接',
    502,
  )
  return {
    token: data.access_token,
    refresh,
    client: env.CLOUDFLARE_OAUTH_CLIENT_ID,
    expires: Date.now() + life * 1000,
  }
}
export async function revoke(env: Settings, service: Service, access: Access) {
  if (!access.refresh || access.client !== env.CLOUDFLARE_OAUTH_CLIENT_ID) return false
  try {
    const { body, headers } = tokenRequest(env, service, { token: access.refresh, token_type_hint: 'refresh_token' })
    const response = await fetch(dash + 'revoke', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(9000),
      headers,
      body,
    })
    await response.body?.cancel()
    return response.ok
  } catch {
    return false
  }
}
export function exchange(env: Settings, service: Service, flow: Pending, code: string) {
  const redirect_uri = callback(env, service)
  if (flow.method === 'oauth')
    return token(env, service, { grant_type: 'authorization_code', redirect_uri, code, code_verifier: flow.verifier })
  return post(
    flow.issuer + '/api/connect/cloudflare/exchange',
    { 'Content-Type': 'application/json' },
    JSON.stringify({ redirect_uri, code }),
  )
}

export function locked(env: Settings, service: Service) {
  if (service === 'email')
    return (
      (env.EMAIL_PROVIDER !== undefined && env.EMAIL_PROVIDER !== 'cloudflare') ||
      env.CLOUDFLARE_EMAIL_ACCOUNT_ID !== undefined ||
      env.CLOUDFLARE_EMAIL_API_TOKEN !== undefined ||
      !!env.EMAIL
    )
  return env.S3_ENDPOINT !== undefined || env.S3_BUCKET !== undefined || env.IMAGE_PUT_URL !== undefined
}
export async function saved<T>(key: CryptoKey, id: ConnectionKey, vault?: CredentialVault): Promise<T | undefined> {
  const entry = vault?.[id]
  if (!entry) return
  try {
    return JSON.parse(await open(key, id, entry)) as T
  } catch {
    throw new HttpError(503, '服务凭据无法解密，请检查部署配置')
  }
}

// 账户邮件、异步任务与请求可能在不同进程中同时刷新。同一个 refresh token 只能被一个租约持有者使用。
async function freshToken(db: RelationalDb, env: Settings, key: CryptoKey, original: Connection) {
  const id = ('cf:' + original.service) as ConnectionKey
  const failed = 'Cloudflare 授权已失效，请重新连接'
  for (let i = 0; i < 12; i++) {
    const state = await read(db, (q) => q.credentials(id), { workspaces: [] })
    const current = await saved<Connection>(key, id, state.credentials)
    check(
      current && current.version === original.version && current.access.client === env.CLOUDFLARE_OAUTH_CLIENT_ID,
      failed,
      409,
    )
    const { access } = current
    if (access.expires! > Date.now() + 60000) return access.token
    if ((access.leaseUntil ?? 0) > Date.now()) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(1000, 100 * (i + 1))))
      continue
    }
    const replace = async (old: Sealed, next: Connection) => {
      const value = await seal(key, id, JSON.stringify(next))
      return write(
        db,
        (q) => q.credentials(id),
        (s) => {
          if (s.credentials?.[id]?.box !== old.box) return
          s.credentials[id] = value
          return value
        },
        { global: true },
      )
    }
    const lease = await replace(state.credentials![id]!, {
      ...current,
      access: { ...access, leaseUntil: Date.now() + 20000 },
    })
    if (!lease) continue
    const next = await token(env, current.service, {
      grant_type: 'refresh_token',
      refresh_token: access.refresh!,
    }).catch(() => null)
    check(next, failed, 502)
    check(await replace(lease, { ...current, access: next }), failed, 409)
    return next.token
  }
  check(false, 'Cloudflare 正在刷新授权，请稍后重试', 503)
}

export function siteFilesLocked(env: Settings) {
  return Object.keys(env).some((k) => k.startsWith('MEDIA_S3_') || k === 'JOURNAL_FILES' || k === 'TICKET_FILES')
}
export async function resolveCloudflare(db: RelationalDb, env: Settings, vault: CredentialVault, key: CryptoKey) {
  for (const service of ['email', 'r2'] as const) {
    if (locked(env, service)) continue
    const current = await saved<Connection>(key, ('cf:' + service) as ConnectionKey, vault)
    if (!current || current.service !== service) continue
    const access = async () =>
      current.access.refresh && current.access.expires! <= Date.now() + 60000
        ? freshToken(db, env, key, current)
        : current.access.token
    if (current.service === 'email') {
      env.EMAIL_PROVIDER = 'cloudflare'
      env.EMAIL_FROM ??= current.from
      env.CLOUDFLARE_EMAIL_ACCOUNT_ID = current.accountId
      env.CLOUDFLARE_EMAIL_API_TOKEN = current.access.token
      env.cloudflareAccess = access
    } else {
      const bucket = storage(current.location, access)
      env.resultStorage = bucket.results
      env.testR2 = bucket.test
      if (bucket.files && !siteFilesLocked(env)) {
        env.connectedFiles = bucket.files
        env.fileReadChecks = Object.fromEntries(
          Object.entries(bucket.files).map(([name, adapter]) => [
            name,
            async () => {
              await adapter.get(crypto.randomUUID())
            },
          ]),
        )
      }
    }
  }
}

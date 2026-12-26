import { DomainError } from '../contracts/messages.ts'
import { configuredOrigin, siteCookieName } from '../contracts/site-origin.ts'
import type { EventFacts } from '../domain/model.ts'
import type { CredentialVault } from './settings.ts'
import type { RoleGroup } from './roles.ts'
import { providers, type ProviderEnv } from '../providers/index.ts'
import { execute, initial, type Context, type User } from '../domain/index.ts'
import { HttpError, type RelationalDb } from './storage.ts'

export type Input = Record<string, unknown>
export type Settings = import('./media-s3.ts').MediaS3Config & ProviderEnv & {
  TENON_SHARED_HTML?: string; TENON_SALES_PAUSED?: string
  BETTER_AUTH_SECRET?: string; BETTER_AUTH_URL?: string; TENON_REGISTRATION?: string; TENON_BOOTSTRAP_INVITE?: string; GOOGLE_ONE_TAP?: string
  TENON_RECONCILE?: string; ADMIN_EMAIL?: string; TENON_SANDBOX?: string; APP_URL?: string
  GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string
  GITHUB_CLIENT_ID?: string; GITHUB_CLIENT_SECRET?: string
  NOTIFY_LOCALE?: string; FEISHU_LOCALE?: string; WECOM_LOCALE?: string; TELEGRAM_LOCALE?: string
  NOTIFY_WEBHOOK_URL?: string; NOTIFY_SECRET?: string
  FEISHU_WEBHOOK_URL?: string; FEISHU_SIGNING_SECRET?: string; LARK_WEBHOOK_URL?: string; LARK_SIGNING_SECRET?: string; LARK_LOCALE?: string; WECOM_WEBHOOK_URL?: string
  TELEGRAM_BOT_TOKEN?: string; TELEGRAM_CHAT_ID?: string
  EMAIL_OTP_ENABLED?: string
  RESEND_API_KEY?: string; EMAIL_FROM?: string; EMAIL_REPLY_TO?: string; EMAIL_PROVIDER?: string
  EMAIL?: Pick<import('@cloudflare/workers-types').SendEmail, 'send'>
  /** Internal adapters, never serialized into the client state or persisted. */
  fileReadChecks?: Partial<Record<'blog'|'tickets'|'avatars',()=>Promise<void>>>
  CLOUDFLARE_OAUTH_CLIENT_ID?: string; CLOUDFLARE_OAUTH_CLIENT_SECRET?: string
  CLOUDFLARE_OAUTH_AUTH_METHOD?: string; CLOUDFLARE_EMAIL_SCOPES?: string; CLOUDFLARE_R2_SCOPES?: string
  TENON_CLOUDFLARE_ADMIN?: string
  TENON_CLOUDFLARE_CONNECT_URL?: string
  CLOUDFLARE_EMAIL_ACCOUNT_ID?: string; CLOUDFLARE_EMAIL_API_TOKEN?: string
  cloudflareAccess?: (service: 'email' | 'r2') => Promise<string>
  testR2?: ()=>Promise<void>
  connectedFiles?: import('./media-files.ts').FileStores
  TENON_SETTINGS_ENABLED?: string; TENON_SETTINGS_KEY?: string
}
export type Session = { userId: string; digest: string; expiresAt: number }
export type Agent = { serviceAccountId?:string; keyPrefix?:string; lastUsedAt?:number; credentialVersion?: number; id: string; name: string; userId: string; digest: string; scopes: string[]; expiresAt: number; createdAt: number; revokedAt?: number }
type Approval = {
  id: string; agentId: string; operation: string; input: Input; createdAt: number; quote?: Input
  status: 'pending' | 'approved' | 'rejected'; decidedAt?: number
}
type Audit = { status?:string; targetId?:string; durationMs?:number; roleChange?: Input; id: string; userId: string; operation: string; agentId?: string; createdAt: number }
type Receipt = { key: string; hash: string; result: unknown; expiresAt: number }
export type EventPayload = {
  facts?: EventFacts
  eventId: string; eventType: string; workspaceId: string; aggregateId: string; occurredAt: number; version: 1
}
export type Delivery = {
  payload: EventPayload
  id: string; operation: string; createdAt: number; channel: string
  status: 'pending' | 'failed' | 'sent'; attempts: number; nextAt: number; lastError?: string; lease?: string
}
// 仅包含本次操作选择的记录及待新增的实体。未查询的集合保持为空。
export type SelectedRecords = {
  signupOrigin?: import('./acquisition.ts').Origin & {id:string; createdAt:number}
  credentials?: CredentialVault
  roles: RoleGroup[]
  deliveries: Delivery[]
  domain: ReturnType<typeof initial>
  users: User[]
  ownerId?: string
  disabled: Record<string, number>
  credentialIds: Record<string, string>
  passwords: Record<string, string>
  sessions: Session[]
  codes: (Session & { purpose: 'reset' | 'verify' })[]
  newServicePrincipal?: { id:string; sponsorId:string; name:string; createdAt:number }
  agents: Agent[]
  approvals: Approval[]
  audit: Audit[]
  receipts: Receipt[]
}

export function emptyRecords(): SelectedRecords {
  return { roles: [], deliveries: [], domain: initial(), users: [], disabled: {}, credentialIds: {}, passwords: {}, sessions: [], codes: [], agents: [], approvals: [], audit: [], receipts: [] }
}
export function sandbox(env: Settings) { return env.TENON_SANDBOX === 'true' }
export function requestOrigin(env: Settings, url: URL) {
  if (env.APP_URL === undefined && env.BETTER_AUTH_URL === undefined) return url.origin
  const origin = configuredOrigin(env)
  check(origin, '请检查认证与应用的站点地址', 503)
  return origin
}
export function oauthNames(env: Settings) {
  const names: string[] = []
  if (configuredOrigin(env) && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) names.push('google')
  if (configuredOrigin(env) && env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) names.push('github')
  return names
}
export function context(s: SelectedRecords, env: Settings, user: User | null): Context {
  return { user, users: s.users, now: Date.now(), sandbox: sandbox(env), salesPaused: env.TENON_SALES_PAUSED === 'true', providers: providers(env) }
}

export function record(s: SelectedRecords, userId: string, operation: string, agentId?: string, roleChange?: Input,
  outcome:Pick<Audit,'status'|'targetId'|'durationMs'> = {}) {
  s.audit.unshift({ status:'succeeded', ...outcome, id: crypto.randomUUID(), userId, operation, agentId, roleChange, createdAt: Date.now() })
}

export function check(ok: unknown, message: string, status = 400): asserts ok {
  if (!ok) throw new HttpError(status, message)
}
export function object(input: unknown): input is Input {
  return !!input && typeof input === 'object' && !Array.isArray(input)
}
export function nameOf(name: unknown) {
  check(typeof name === 'string' && name.trim().length && name.trim().length <= 60, '名称应为 1 至 60 个字符')
  return name.trim()
}
export function run(s: SelectedRecords, ctx: Context, name: string, input: Input) {
  try { return execute(s.domain, ctx, name, input) ?? {} }
  catch (error) {
    if (error instanceof DomainError) throw new HttpError(error.status, error.payload)
    if (!(error instanceof Error) || error instanceof TypeError) throw error
    const status = 'status' in error && typeof error.status === 'number' ? error.status : 400
    throw new HttpError(status, error.message)
  }
}
export function cookieValue(req: Request, name: string) {
  name = siteCookieName(new URL(req.url), name)
  return req.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(name + '='))?.slice(name.length + 1)
}
export function cookie(req: Request, name: string, value: string, age: number) {
  return siteCookieName(new URL(req.url), name) + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age +
    (new URL(req.url).protocol === 'https:' ? '; Secure' : '')
}
export { day } from '../domain/model.ts'
export const secret = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
const encoder = new TextEncoder()
export function hex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), v => v.toString(16).padStart(2, '0')).join('')
}
export async function sha(text: string) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
}

export async function throttle(store: RelationalDb, scope: string, max: number, ms = 60_000) {
  const until = (Math.floor(Date.now() / ms) + 1) * ms
  const count = await store.count(await sha(scope + ':' + until), until)
  check(count <= max, '请求过于频繁，请稍后再试', 429)
}

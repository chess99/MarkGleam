import { derive, open, seal, type Sealed } from './credential-seal.ts'
import type { ConnectionKey } from '../integrations/cloudflare/server/connect.ts'
import { testService } from './admin.ts'
import { botEndpoint } from './service-probes.ts'
import { read, write } from './db/select.ts'
import { enabled, product } from '../product.ts'
import type { User } from '../domain/index.ts'
import { sessionDigest, sessionUser, verifyPassword } from './auth.ts'
import {
  check, day, record, sandbox, throttle,
  type Input, type Settings, type SelectedRecords,
} from './model.ts'
import { HttpError, type RelationalDb } from './storage.ts'

// Allowlisted service settings only. Bot URLs have fixed vendor hosts; arbitrary endpoints and deployment identity are immutable.
const fields = [
  ['EMAIL_OTP_ENABLED', 'Email OTP', 'Enabled (true/false)', 'identity'],
  ['STRIPE_SECRET_KEY', 'Stripe', 'API 密钥', 'billing'],
  ['STRIPE_WEBHOOK_SECRET', 'Stripe', '回调签名密钥', 'billing'],
  ['CREEM_API_KEY', 'Creem', 'API 密钥', 'billing'],
  ['CREEM_WEBHOOK_SECRET', 'Creem', '回调签名密钥', 'billing'],
  ['PAYPAL_CLIENT_ID', 'PayPal', '客户端 ID', 'billing'],
  ['PAYPAL_CLIENT_SECRET', 'PayPal', '客户端密钥', 'billing'],
  ['PAYPAL_WEBHOOK_ID', 'PayPal', '回调 ID', 'billing'],
  ['OPENAI_API_KEY', 'OpenAI', 'API 密钥', 'ai'],
  ['GEMINI_API_KEY', 'Gemini', 'API 密钥', 'ai'],
  ['FAL_KEY', 'fal', 'API 密钥', 'ai'],
  ['KIE_API_KEY', 'Kie', 'API 密钥', 'ai'],
  ['REPLICATE_API_TOKEN', 'Replicate', 'API 令牌', 'ai'],
  ['GOOGLE_CLIENT_ID', 'Google OAuth', 'Client ID', 'identity'],
  ['GOOGLE_CLIENT_SECRET', 'Google OAuth', 'Client secret', 'identity'],
  ['GITHUB_CLIENT_ID', 'GitHub OAuth', 'Client ID', 'identity'],
  ['GITHUB_CLIENT_SECRET', 'GitHub OAuth', 'Client secret', 'identity'],
  ['GOOGLE_ONE_TAP', 'Google One Tap', 'Enabled (true/false)', 'identity'],
  ['FEISHU_WEBHOOK_URL','Feishu','Bot webhook','notify'],
  ['FEISHU_SIGNING_SECRET','Feishu','Bot signing secret','notify'],
  ['FEISHU_LOCALE','Feishu','Bot language (en/zh)','notify'],
  ['LARK_WEBHOOK_URL','Lark','Bot webhook','notify'],
  ['LARK_SIGNING_SECRET','Lark','Bot signing secret','notify'],
  ['LARK_LOCALE','Lark','Bot language (en/zh)','notify'],
  ['RESEND_API_KEY', 'Resend', 'API 密钥', 'email'],
] as const
type Field = typeof fields[number][0]
export type CredentialVault = Partial<Record<Field | ConnectionKey, Sealed>>

export function settingsEnabled(env: Settings) {
  return !sandbox(env) && env.TENON_SETTINGS_ENABLED === 'true'
}
export function cloudflareAdminEnabled(env: Settings) {
  return settingsEnabled(env) && env.TENON_CLOUDFLARE_ADMIN === 'true'
}
function active(env: Settings) {
  return fields.filter(([id, , , module]) =>
    (module === 'notify' || module === 'email' || module === 'identity' || enabled(module)) && !(String(id) === 'OPENAI_API_KEY' && env.OPENAI_BASE_URL))
}
export function isOwner(s: SelectedRecords, env: Settings, user: User | null): user is User {
  return !!user && user.role === 'admin' && user.verified && !s.disabled[user.id] &&
    user.email === env.ADMIN_EMAIL?.trim().toLowerCase() && !!s.passwords[user.id]
}

const bilingualLabels:Record<string,[string,string]>={
  'API 密钥':['API 密钥','API key'],'API 令牌':['API 令牌','API token'],'回调签名密钥':['回调签名密钥','Webhook signing secret'],
  '客户端 ID':['客户端 ID','Client ID'],'Client ID':['客户端 ID','Client ID'],
  '客户端密钥':['客户端密钥','Client secret'],'Client secret':['客户端密钥','Client secret'],
  '回调 ID':['回调 ID','Webhook ID'],'Enabled (true/false)':['启用（true/false）','Enabled (true/false)'],
  'Bot webhook':['机器人 Webhook','Bot webhook'],'Bot signing secret':['机器人签名密钥','Bot signing secret'],
  'Bot language (en/zh)':['机器人语言（en/zh）','Bot language (en/zh)'],
}
export function settingsSummary(s: SelectedRecords, env: Settings, user: User | null,language:'en'|'zh'='zh',effective:Settings=env) {
  if (!settingsEnabled(env) || !isOwner(s, env, user)) return undefined
  const legacyPayment = (service: string, module: string) => module === 'billing' &&
    !!product.paymentChannels && !product.paymentChannels.includes(service.toLowerCase())
  return {
    cloudflare: cloudflareAdminEnabled(env),
    // 不引导新增未开放渠道的凭据。保留既有配置的维护入口，历史订单仍按原渠道处理。
    fields: active(env).filter(([id, service, , module]) =>
      !legacyPayment(service, module) || env[id] !== undefined || s.credentials?.[id]
    ).map(([id, service, label, module]) => ({
      ...(legacyPayment(service, module) && { legacyPayment:true }),
      ...(id==='EMAIL_OTP_ENABLED' && {enabled:effective.EMAIL_OTP_ENABLED===undefined?!!product.emailOtp:effective.EMAIL_OTP_ENABLED==='true'}),
      ...(id==='GOOGLE_ONE_TAP' && {enabled:effective.GOOGLE_ONE_TAP==='true'}),
      id, service, label:bilingualLabels[label]?.[language==='en'?1:0]??label,
      source: env[id] !== undefined ? 'environment' : s.credentials?.[id] ? 'database' : 'unset',
      configured: env[id] !== undefined ? !!env[id] : !!s.credentials?.[id],
    } as const)),
  }
}

// 每次请求从数据库加载一份独立快照。任何解密错误都中止本请求，不使用陈旧值。
export async function requestSettings(store: RelationalDb, deployment: Settings, state?: SelectedRecords): Promise<Settings> {
  if (!settingsEnabled(deployment)) return deployment
  const { key } = await derive(deployment)
  const { credentials } = state ?? await read(store, q => q.credentials(), { workspaces: [] })
  if (!credentials) return deployment
  const resolved = { ...deployment }
  try {
    for (const [id] of active(deployment)) {
      if (deployment[id] !== undefined || !Object.hasOwn(credentials, id)) continue
      resolved[id] = await open(key, id, credentials[id]!)
    }
    if (cloudflareAdminEnabled(deployment) && (credentials['cf:email'] || credentials['cf:r2'])) {
      const { resolveCloudflare } = await import('../integrations/cloudflare/server/connect.ts')
      await resolveCloudflare(store, resolved, credentials, key)
    }
  } catch { throw new HttpError(503, '服务凭据无法解密，请检查部署配置') }
  return resolved
}

function validFieldValue(id:Field,value:unknown):value is string {
  if(typeof value!=='string') return false
  if(id==='GOOGLE_ONE_TAP' || id==='EMAIL_OTP_ENABLED') return ['true','false'].includes(value)
  if(id==='LARK_LOCALE' || id==='FEISHU_LOCALE') return ['en','zh','en-US','zh-CN'].includes(value)
  if(id==='LARK_WEBHOOK_URL' || id==='FEISHU_WEBHOOK_URL') return botEndpoint(id==='LARK_WEBHOOK_URL'?'lark':'feishu',value)
  return /^[!-~]{8,2048}$/.test(value)
}
// Inspect only one unsaved owner-entered field. No value, receipt, audit payload or
// capability is persisted. A webhook signing secret cannot be verified by testing a different API key.
export async function probeSettingDraft(store:RelationalDb,env:Settings,req:Request,input:Input) {
  check(settingsEnabled(env) && !req.headers.has('authorization') && new URL(req.url).protocol==='https:','未开放凭据管理',403)
  check(Object.keys(input).every(k=>['id','value','password'].includes(k)),'请求字段无效')
  const session=await sessionDigest(req)
  const state=await read(store,q=>q.identity({session},true),{workspaces:[]})
  const owner=sessionUser(state,session)
  check(isOwner(state,env,owner),'需要站点所有者登录',403)
  const id=active(env).find(([key])=>key===input.id)?.[0]
  check(id && env[id]===undefined,'此项不可在后台修改',403)
  check(validFieldValue(id,input.value),'配置格式无效')
  await throttle(store,'settings:'+owner.id,15,600000)
  await verifyPassword(input.password,state.passwords[owner.id])
  const effective={...await requestSettings(store,env),[id]:input.value}
  const checks:Partial<Record<Field,string>>={
    RESEND_API_KEY:'email',
    STRIPE_SECRET_KEY:'stripe',CREEM_API_KEY:'creem',
    OPENAI_API_KEY:'openai',GEMINI_API_KEY:'gemini',REPLICATE_API_TOKEN:'replicate',KIE_API_KEY:'kie',
  }
  const service=checks[id]
  if(!service || (service==='email' && (effective.EMAIL_PROVIDER==='cloudflare' || (!effective.EMAIL_PROVIDER && effective.EMAIL))))
    return {ok:true,evidence:'configuration'}
  // Authenticate the draft API key directly, even on initial setup before the
  // separate webhook/sender fields are populated. No external address is user-entered.
  return testService(effective,service,true)
}

export async function changeSetting(store: RelationalDb, env: Settings, req: Request, input: Input) {
  check(settingsEnabled(env) && !req.headers.has('authorization') && new URL(req.url).protocol === 'https:',
    '未开放凭据管理', 403)
  const session = await sessionDigest(req)
  const state = await read(store, async q => {
    await q.identity({ session }, true)
    if (typeof input.id === 'string') await q.credentials(input.id)
  })
  const owner = sessionUser(state, session)
  check(isOwner(state, env, owner), '需要站点所有者登录', 403)
  const id = active(env).find(([key]) => key === input.id)?.[0]
  check(id && env[id] === undefined, '此项不可在后台修改', 403)
  const remove = input.remove === true
  const names = ['id', 'password', remove ? 'remove' : 'value']
  check(Object.keys(input).every(k => names.includes(k)), '请求字段无效')
  const value = remove ? null : input.value
  if(!remove) check(validFieldValue(id,value),'配置格式无效')
  const token = req.headers.get('idempotency-key')
  check(token && /^[!-~]{1,128}$/.test(token), '缺少有效的幂等键')
  await throttle(store, 'settings:' + owner.id, 15, 600000)
  const previous = state.passwords[owner.id]
  await verifyPassword(input.password, previous)
  const { key, sign } = await derive(env)
  const receipt = await sign(['key', owner.id, token])
  const fingerprint = await sign(['payload', receipt, id, value])
  const encrypted = remove ? null : await seal(key, id, value as string)
  return write(store, async q => {
    await q.identity({ session }, true)
    await q.credentials(id)
    await q.receipt(receipt)
  }, s => {
    const current = sessionUser(s, session)
    check(isOwner(s, env, current) && current.id === owner.id && s.passwords[current.id] === previous,
      '授权已变化，请重新登录', 403)
    const existing = s.receipts.find(v => v.key === receipt)
    if (existing) {
      check(existing.hash === fingerprint, '幂等键已被其他请求使用', 409)
      return { ok: true }
    }
    // 并发更换同一个字段时拒绝覆盖另一位操作者刚提交的值。
    check(state.credentials?.[id]?.box === s.credentials?.[id]?.box, '凭据已变化，请刷新后重试', 409)
    s.credentials ??= {}
    if (encrypted) s.credentials[id] = encrypted
    else delete s.credentials[id]
    record(s, current.id, (remove ? 'settings.remove.' : 'settings.save.') + id)
    s.receipts.push({ key: receipt, hash: fingerprint, result: { ok: true }, expiresAt: Date.now() + day })
    return { ok: true }
  }, { global: true })
}

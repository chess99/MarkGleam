import { discovery } from './discovery.ts'
import { DomainError } from '../contracts/messages.ts'
import { moduleStores } from './modules.ts'
import { requestLanguage, errorText } from './request-locale.ts'
import { checkOwner } from './identity/owner.ts'
import { read, write } from './db/select.ts'
import { enabled } from '../product.ts'
import { provider, providerRoute } from '../providers/index.ts'
import type { ProviderAudit } from '../providers/types.ts'
import { action, identify, permitted } from './actions.ts'
import { finishCredentialUsage } from './actions.ts'
import { services as serviceStatus } from './admin.ts'
import { choices, recordPublicEvent, saveChoices } from './acquisition.ts'
import { auth, sessionDigest, sessionUser } from './auth.ts'
import { check, context, requestOrigin, object, record, sandbox, throttle, type Settings } from './model.ts'
import { cloudflareAdminEnabled, requestSettings, settingsEnabled, changeSetting, probeSettingDraft } from './settings.ts'
import { readPresentation, siteEditor } from './site-presentation.ts'
import { channels, flush } from './outbox.ts'
import { otpLimitId, OtpRetry } from './identity/otp.ts'
import { InviteDenied } from './identity/control.ts'
import { installLookup, social } from './identity/bridge.ts'
import { adminInvitations } from './identity/control.ts'
import { openapi } from './protocol.ts'
import { HttpError, type RelationalDb } from './storage.ts'
import { avatar } from './avatar.ts'
import type { FileStores } from './media-files.ts'
export type { Settings }

import { browserState, isolated } from './session-state.ts'
import { loadPage } from './page.ts'
export { isolated }

// Select the actual destinations from this request's resolved settings; never queue
// secret URLs in jobs. Scheduled retries independently reload the latest credentials.
function destinations(db:RelationalDb,env:Settings):RelationalDb {
  return db.policy ? {...db,policy:{...db.policy,channels:channels(env)}} : db
}

async function cloudflareSettings(store: RelationalDb, env: Settings, req: Request, input?: Record<string, unknown>) {
  check(cloudflareAdminEnabled(env), '未开放凭据管理', 403)
  const { cloudflareAdmin } = await import('../integrations/cloudflare/server/admin.ts')
  return cloudflareAdmin(store, env, req, input)
}

async function handle(store: RelationalDb, env: Settings, req: Request, address: string, files:FileStores, defer?: (job: Promise<void>) => void): Promise<Response> {
  const deployment = env
  const url = new URL(req.url)
  const path = url.pathname
  if (sandbox(env)) {
    check(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), '沙盒仅支持本机访问', 403)
  }
  check(store.mode === (sandbox(env) ? 'sandbox' : 'production'), '数据库环境不匹配', 503)
  installLookup(store,env,req)
  if (req.headers.has('cookie') || req.headers.has('authorization') || path.startsWith('/api/auth/') || path.startsWith('/api/identity/')) {
    await checkOwner(store)
  }
  const origin = requestOrigin(env, url)
  const avatarPath = path === '/api/account/avatar' || path.startsWith('/api/account/avatar/')
  const media = moduleStores.find(module => enabled(module.name) &&
    module.mediaPaths?.some(prefix => path === prefix || path.startsWith(prefix + '/')))
  if (req.method === 'POST' && (avatarPath || media)) {
    check(req.headers.get('origin') === origin,'拒绝跨站请求',403)
    await throttle(store,'file-route:'+address,180)
  }
  if (settingsEnabled(deployment) && (path === '/api/auth/delete' || avatarPath || media)) {
    const effective = await requestSettings(store,deployment)
    if (effective.connectedFiles) files = effective.connectedFiles
  }
  if (avatarPath) return avatar(store,req,files)
  const http = { store, env, req, path, url, files, defer }
  if (req.method === 'GET' || (media && req.method === 'POST')) {
    for (const module of media ? [media] : moduleStores) {
      if (!enabled(module.name) || !module.route) continue
      const response = await module.route(http)
      if (response) return response
    }
    if (media) throw new HttpError(404, '接口不存在')
  }
  if (path === '/api/acquisition/preferences') {
    if (req.method === 'GET') return Response.json(choices(req), {headers: {'cache-control':'private, no-store'}})
    return saveChoices(req,origin)
  }
  if (path === '/api/events') return recordPublicEvent(store,req,origin,Date.now(),()=>throttle(store,'public-events:'+address,90))
  if (req.method === 'GET') {
    const start=/^\/api\/auth\/oauth\/(google|github)$/.exec(path), callback=/^\/api\/identity\/callback\/(google|github)$/.exec(path)
    if(start || callback) {
      await throttle(store,'oauth:'+address,30)
      const effective=await requestSettings(store,deployment)
      return social(destinations(store,effective),effective,req,(start || callback)![1] as 'google'|'github',!!callback)
    }
    if (path === '/api/admin/cloudflare' || /^\/api\/admin\/cloudflare-(email|r2)\/callback$/.test(path))
      return cloudflareSettings(store, deployment, req)
    if (path === '/api/admin/invitations') return Response.json(await adminInvitations(store,req,'list'))
    if (path==='/ads.txt') {
      const {adsenseId}=await readPresentation(store)
      return new Response(adsenseId?'google.com, '+adsenseId.slice(3)+', DIRECT, f08c47fec0942fa0\n':'', {status:adsenseId?200:404,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}})
    }
    if (['/sitemap.xml', '/robots.txt', '/llms.txt'].includes(path)) return discovery(store, path, origin)
    if (path === '/api/openapi.json') return openapi(new URL(origin))
    if (path === '/api/operations') {
      const actor = await identify(req)
      const state = await read(store, q => q.identity(actor), { workspaces: [] })
      const { user, agent } = actor(state)
      const operations = permitted(state, user, agent)
      if (url.searchParams.get('describe') === 'site')
        return Response.json({siteName:(await readPresentation(store)).brand, operations})
      return Response.json(operations)
    }
    if (path === '/api/admin/site-presentation') {
      check(sandbox(env) || url.protocol === 'https:', '需要 HTTPS', 403)
      return Response.json(await siteEditor(store, req))
    }
    // Read configuration status only when an interactive administrator opens Services.
    // Do not copy this growing inventory into the general workspace snapshot.
    if (path === '/api/admin/services') {
      check(!req.headers.has('authorization'), '需要浏览器会话', 403)
      const session = await sessionDigest(req)
      const identity = await read(store, q => q.identity({ session }), { workspaces: [] })
      const user = sessionUser(identity, session)
      check(user, '请先登录', 401)
      check(user.role === 'admin', '需要管理员权限', 403)
      return Response.json(serviceStatus(await requestSettings(store, deployment)))
    }
    check(path === '/api/state' || path === '/api/session', '接口不存在', 404)
    if (path === '/api/session' && url.searchParams.has('page')) {
      const page = url.searchParams.get('page')!
      check(page.startsWith('/') && page.length <= 4096, '无效页面路径')
      return Response.json(await loadPage(store, env, req, page,
        Number(url.searchParams.get('offset'))), { headers: { 'cache-control': 'private, no-store' } })
    }
    const route = path === '/api/state' ? undefined : url.searchParams.get('route') ?? ''
    return Response.json(await browserState(store, deployment, req, route, Number(url.searchParams.get('offset'))))
  }
  check(req.method === 'POST', '不支持的请求方式', 405)
  const route = providerRoute(path)
  const webhook = route?.auth === 'webhook'
  const agent = req.headers.has('authorization')
  if (!webhook) {
    const source = req.headers.get('origin')
    check(source === origin || (agent && !source), '拒绝跨站请求', 403)
    check(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json', '请提交 JSON 数据', 415)
  }
  const identity = path.startsWith('/api/auth/')
  await throttle(store, (identity ? 'auth:' : 'post:') + address, identity ? 40 : 240)
  const authName = identity ? path.slice('/api/auth/'.length) : ''
  if (!identity && path !== '/api/admin/site-presentation' && path !== '/api/admin/cloudflare') env = await requestSettings(store, deployment)
  else if (authName === 'otp/send' || authName === 'otp/verify') {
    await throttle(store,authName+':'+await otpLimitId(env,'ip',address),authName==='otp/send' ? 6 : 15)
    env = await requestSettings(store,deployment)
  }
  else if (authName === 'one-tap' || authName === 'one-tap/challenge') env = await requestSettings(store,deployment)
  else if (['register', 'forgot', 'resend'].includes(authName)) {
    try { env = await requestSettings(store, deployment) }
    catch (error) {
      if (!(error instanceof HttpError) || error.status !== 503) throw error
      // Broken credential configuration must not make password authentication unusable.
      env = { ...deployment, RESEND_API_KEY: undefined }
    }
  }
  store=destinations(store,env)
  if (route) {
    check(enabled(route.name), '该模块未启用', 403)
    check(!agent || webhook, '需要浏览器会话', 403)
    check(!sandbox(env) || route.local, '沙盒不允许调用外部服务', 403)
    const session = await sessionDigest(req)
    if (!webhook) check(sessionUser(await read(store, q => q.identity({ session }), { workspaces: [] }), session), '请先登录', 401)
    return provider(req, env, (fn, target) => {
      let audit: ProviderAudit | void
      return write(store, async q => {
        if (!webhook) await q.identity({ session })
        const user = webhook ? null : sessionUser(q.s, session)
        check(webhook || user, '请重新登录', 401)
        if (route.auth === 'admin') check(user?.role === 'admin' && user.verified, '需要已验证的站点管理员', 403)
        audit = await route.handler.prepare(q, user?.id, target)
      }, s => {
        const user = webhook ? null : sessionUser(s, session)
        check(webhook || user, '请重新登录', 401)
        const result = fn(s.domain, context(s, env, user))
        if (audit) audit(s, user?.id ?? 'system')
        else if (route.auth !== 'admin') record(s, user?.id ?? 'system', path)
        return result
      }, { workspaces: [] })
    }, address, route)
  }
  const body = await req.text()
  check(body.length <= 256 * 1024, '请求体过大', 413)
  let input: unknown
  try { input = JSON.parse(body) } catch { throw new HttpError(400, '请求体无法解析') }
  check(object(input), '请提交 JSON 对象')
  for (const module of moduleStores) {
    if (!enabled(module.name) || !module.post) continue
    const response = await module.post({ ...http, store, env }, input)
    if (response) return response
  }
  if (path === '/api/admin/site-presentation') {
    check(sandbox(env) || url.protocol === 'https:', '需要 HTTPS', 403)
    return Response.json(await siteEditor(store, req, input))
  }
  if (path === '/api/admin/cloudflare') return cloudflareSettings(store, deployment, req, input)
  if (path === '/api/admin/settings/test') return Response.json(await probeSettingDraft(store,deployment,req,input))
  if (path === '/api/admin/settings') return Response.json(await changeSetting(store, deployment, req, input))
  if (identity) {
    check(!agent, '身份接口不接受令牌', 403)
    return auth(store, env, req, authName, input, files)
  }
  check(path.startsWith('/api/actions/'), '接口不存在', 404)
  return Response.json(await action(store, env, req, path.slice('/api/actions/'.length), input,
    req.headers.get('idempotency-key'), req.headers.get('x-preview') === 'true'))
}

// SSR 与会话 API 都使用当前运行环境的存储绑定，不在页面加载时探测存储桶。
export function withFileChecks(env: Settings, files: FileStores): Settings {
  return {...env,fileReadChecks:Object.fromEntries(Object.entries(files).filter(([,storage])=>!!storage).map(([key,storage])=>
    [key,async()=>{ await storage.get(crypto.randomUUID()) }]))}
}

export function createApi(db: RelationalDb, env: Settings, options: { files?: FileStores; defer?: (task: Promise<void>) => void } = {}) {
  const { files = {}, defer } = options
  env = withFileChecks(env, files)
  const store = isolated(db, env)
  if (store.policy && defer) store.policy.afterCommit = ids => defer(
    flush(store, env, ids).catch(() => { console.error('通知投递等待定时重试') }),
  )
  return async (req: Request, address = 'local') => {
    let response: Response
    const language = requestLanguage(req)
    const scoped = store.policy ? {...store,policy:{...store.policy,language}} : store
    try { response = await handle(scoped, env, req, address, files, defer) }
    catch (error) {
      const known = error instanceof HttpError || (error instanceof Error && 'status' in error &&
        typeof error.status === 'number' && error.status >= 400 && error.status < 500)
      if (!known) console.error('请求处理失败', error instanceof Error ? error.name : 'unknown')
      const otp = new URL(req.url).pathname.startsWith('/api/auth/otp/')
      const retryAfter = otp && error instanceof HttpError && error.status===429 ?
        error instanceof OtpRetry ? error.retryAfter : 60 - Math.floor(Date.now()/1000)%60 : undefined
      response = Response.json({
        error: errorText(error instanceof DomainError ? error.payload : known ? error.message : '服务暂时不可用',language,known ? Number(error.status):500),
        ...(otp && error instanceof InviteDenied && { errorCode:'invitation_required' }),
        ...(retryAfter && { retryAfter }),
      }, { status: known ? Number(error.status) : 500, headers: retryAfter ? {'Retry-After':String(retryAfter)} : undefined })
    }
    if (enabled('agents')) await finishCredentialUsage(store,req).catch(()=>console.warn('Credential usage timestamp unavailable'))
    if (!response.headers.has('cache-control')) response.headers.set('cache-control', 'no-store')
    response.headers.set('x-content-type-options', 'nosniff')
    return response
  }
}

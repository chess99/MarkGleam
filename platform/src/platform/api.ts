import { requestLanguage, errorText, localizedResults } from './request-locale.ts'
// @module ai
import { downloadWork } from '../providers/models.ts'
import { media, mediaType } from '../domain/render.ts'
import type { Task } from '../domain/model.ts'
// @end
import { article, search } from './db/search.ts' // @only content
import { showcase as searchShowcase } from './db/search.ts' // @only showcase
import { access } from './db/repo.ts'
import { chatStream } from './chat-stream.ts' // @only ai
import { read, write, reconcile } from './db/select.ts'
import { ensureReferral } from './db/select.ts' // @only affiliate
import { sql } from 'drizzle-orm'
import { enabled, product } from '../product.ts'
import { permissions } from './roles.ts'
import { publicProviders, visible } from './features.ts'
import { view } from '../domain/index.ts'
import { provider } from '../providers/index.ts' // @only billing
import { action, identify, permitted } from './actions.ts'
import { publicAgent, finishCredentialUsage } from './actions.ts' // @only agents
import { services as serviceStatus } from './admin.ts'
import { recordPublicEvent, saveChoices } from './acquisition.ts'
import { accountMail } from './account-mail.ts'
import { auth, sessionDigest, sessionUser } from './auth.ts'
import { check, context, requestOrigin, oauthNames, object, record, sandbox, throttle, type Settings } from './model.ts'
import { requestSettings, settingsEnabled, settingsSummary, changeSetting, probeSettingDraft } from './settings.ts'
import { publicPresentation, readPresentation, siteEditor } from './site-presentation.ts'
import { channels, flush } from './outbox.ts'
import { installLookup, social } from './identity/bridge.ts'
import { adminInvitations, policy as registrationPolicy, enabledOneTap } from './identity/control.ts'
import { openapi } from './protocol.ts'
import { mcp } from './protocol.ts' // @only agents
import { HttpError, type RelationalDb } from './storage.ts'
import { avatar } from './avatar.ts'
import type { FileStores } from './media-files.ts'
import { editorial } from './editorial.ts' // @only content
import { ticketFiles } from './ticket-files.ts' // @only support
export type { Settings }

// 沙盒允许本地预览找回链接，禁止两个环境复用同一份账户和会话。
export function isolated(store: RelationalDb, env: Settings): RelationalDb {
  return { ...store, policy: sandbox(env) ? undefined : {
    channels: channels(env), adminEmail: env.ADMIN_EMAIL?.trim().toLowerCase(),
  } }
}

// Select the actual destinations from this request's resolved settings; never queue
// secret URLs in jobs. Scheduled retries independently reload the latest credentials.
function destinations(db:RelationalDb,env:Settings):RelationalDb {
  return db.policy ? {...db,policy:{...db.policy,channels:channels(env)}} : db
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
  const personalRequest = ((path === '/api/state' || path === '/api/access') && req.headers.has('cookie')) || path.startsWith('/api/actions/affiliate.')
  await reconcile(store, personalRequest)
  const origin = requestOrigin(env, url)
  if (req.method === 'POST' && /^\/api\/(account\/avatar$|editorial(?:\/|$)|tickets\/)/.test(path)) {
    check(req.headers.get('origin') === origin,'拒绝跨站请求',403)
    await throttle(store,'file-route:'+address,180)
  }
  if(path==='/api/account/avatar'||path.startsWith('/api/account/avatar/'))return avatar(store,req,files)
  if (enabled('content') && (path==='/api/editorial' || path.startsWith('/api/editorial/') || path.startsWith('/api/blog-images/'))) return editorial(store,req,files) // @only content
  if (enabled('support') && path.startsWith('/api/tickets/')) return ticketFiles(store,req,files) // @only support
  if (enabled('agents') && path === '/api/mcp' && req.method !== 'POST') return new Response(null, {status:405,headers:{allow:'POST'}}) // @only agents
  if (path === '/api/acquisition/preferences') return saveChoices(req,origin)
  if (path === '/api/events') return recordPublicEvent(store,req,origin,Date.now(),()=>throttle(store,'public-events:'+address,90))
  if (req.method === 'GET') {
    const start=/^\/api\/auth\/oauth\/(google|github)$/.exec(path), callback=/^\/api\/identity\/callback\/(google|github)$/.exec(path)
    if(start || callback) {
      await throttle(store,'oauth:'+address,30)
      const effective=await requestSettings(store,deployment)
      return social(destinations(store,effective),effective,req,(start || callback)![1] as 'google'|'github',!!callback)
    }
    if (path === '/api/admin/invitations') return Response.json(await adminInvitations(store,req,'list'))
    if (path==='/ads.txt') {
      const {adsenseId}=await readPresentation(store)
      return new Response(adsenseId?'google.com, '+adsenseId.slice(3)+', DIRECT, f08c47fec0942fa0\n':'', {status:adsenseId?200:404,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}})
    }
    if (['/sitemap.xml', '/robots.txt', '/llms.txt'].includes(path)) {
      const site = publicPresentation(await readPresentation(store))
      const paths = ['/docs', '/changelog', '/privacy', '/terms', '/help']
      if (enabled('billing')) paths.push('/pricing') // @only billing
      if (enabled('showcase') && site.showcaseVisible) paths.push('/showcase') // @only showcase
      // @module content
      if (enabled('content') && site.journalVisible) {
        paths.push('/blog', '/cases')
        for (const post of await access(store, repo => repo.list<{ slug: string }>('posts', sql``, sql`slug`))) paths.push('/blog/' + encodeURIComponent(post.slug))
      }
      // @end
      const pages = ['/', ...paths.filter(path => path !== product.home)]
      const locales = (path:string) => [origin + path, origin + '/zh' + path]
      if (path === '/robots.txt') {
        const privatePages = ['/admin','/account','/settings','/billing','/keys','/rewards','/studio','/inbox','/verify','/reset','/support','/login','/register','/forgot']
        return new Response(['User-agent: *','Disallow: /api/','Disallow: /_serverFn/', ...privatePages.flatMap(p => [p, '/zh'+p]).map(p => 'Disallow: '+p), 'Sitemap: '+origin+'/sitemap.xml',''].join('\n'),{headers:{'content-type':'text/plain; charset=utf-8'}})
      }
      if (path === '/llms.txt') {
        let guide = ''
        if (enabled('agents')) guide = '\n## Agents\n\n- [Agent guide]('+origin+'/api/agents/SKILL.md)\n' // @only agents
        return new Response('# '+site.brand+'\n\n## Public pages / 公开页面\n\n'+pages.flatMap(p => locales(p).map((url,i) => '- ['+p+' ('+(i ? 'zh-CN':'en')+')]('+url+')')).join('\n')+'\n'+guide,{headers:{'content-type':'text/plain; charset=utf-8'}})
      }
      const xml = (s:string) => s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')
      const entries = pages.flatMap(route => {
        const [en,zh] = locales(route).map(xml)
        const alternates = [['en',en],['zh-CN',zh],['x-default',site.discoveryLocale === 'zh-CN' ? zh : en]].map(([lang,url])=>'<xhtml:link rel="alternate" hreflang="'+lang+'" href="'+url+'"/>').join('')
        return [en,zh].map(url=>'<url><loc>'+url+'</loc>'+alternates+'</url>')
      }).join('')
      return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'+entries+'</urlset>', {headers:{'content-type':'application/xml; charset=utf-8'}})
    }
    if (enabled('agents') && path === '/api/agents/SKILL.md') return new Response((await import('./mcp-guide.mjs')).skill, {headers:{'content-type':'text/markdown; charset=utf-8'}}) // @only agents
    if (path === '/api/openapi.json') return openapi()
    if (path === '/api/operations') {
      const actor = await identify(req)
      const state = await read(store, q => q.identity(actor), { workspaces: [] })
      const { user, agent } = actor(state)
      const operations = permitted(state, user, agent)
      if (url.searchParams.get('describe') === 'site')
        return Response.json({siteName:(await readPresentation(store)).brand, operations})
      return Response.json(operations)
    }
    // @module showcase
    if (enabled('showcase') && path === '/api/showcase') {
      check((await readPresentation(store)).showcaseVisible,'Not found',404)
      const params = url.searchParams
      const query = params.get('query')?.trim()
      const limit = Number(params.get('limit') ?? 12), offset = Number(params.get('offset') ?? 0)
      check(!query || query.length <= 254, '搜索词过长')
      check(Number.isSafeInteger(limit) && limit > 0 && limit <= 50 && Number.isSafeInteger(offset) && offset >= 0,
        '分页参数无效')
      return Response.json(await access(store, repo => searchShowcase(repo, { query, limit, offset }), { global: true }))
    }
    // @end
    // @module content
    if (enabled('content') && path === '/api/posts') {
      check((await readPresentation(store)).journalVisible,'Not found',404)
      const params = url.searchParams
      const query = params.get('query')?.trim(), category = params.get('category')?.trim()
      const limit = Number(params.get('limit') ?? 25), offset = Number(params.get('offset') ?? 0)
      check(!query || query.length <= 254, '搜索词过长')
      check(!category || category.length <= 40, '分类过长')
      check(Number.isSafeInteger(limit) && limit > 0 && limit <= 100 && Number.isSafeInteger(offset) && offset >= 0,
        '分页参数无效')
      return Response.json(await access(store, repo => search(repo, 'post.list', { query, category, limit, offset }), { global: true }))
    }
    if (enabled('content') && path.startsWith('/api/posts/')) {
      check((await readPresentation(store)).journalVisible,'Not found',404)
      let slug: string
      try { slug = decodeURIComponent(path.slice('/api/posts/'.length)) }
      catch { throw new HttpError(400, '文章路径无效') }
      check(slug && slug.length <= 120, '文章不存在', 404)
      const post = await access(store, repo => article(repo, slug), { global: true })
      check(post, '文章不存在', 404)
      return Response.json(post)
    }
    // @end
    // @module ai
    const file = /^\/api\/tasks\/([\w-]+)\/media\.(svg|wav)$/.exec(path)
    const download = /^\/api\/tasks\/([\w-]{1,128})\/download$/.exec(path)
    if ((file && sandbox(env) || download) && enabled('ai')) {
      check(!req.headers.has('authorization'), '需要浏览器会话', 403)
      const session = await sessionDigest(req)
      const s = await read(store, async q => {
        await q.identity({ session })
        const user = sessionUser(q.s, session)
        check(user, '请先登录', 401)
        q.s.domain.tasks = await q.repo.list<Task>('tasks', sql`WHERE id=${(download ?? file)![1]}
          AND workspace_id=${await q.space(user.id)} AND user_id=${user.id}`)
      }, { workspaces: [] })
      const task = s.domain.tasks[0]
      if (download) {
        check(task, '作品不存在', 404)
        await throttle(store,'download:'+task.userId,30)
        return downloadWork(await requestSettings(store,deployment),task)
      }
      check(file && task && mediaType(task) === file[2], '作品不存在', 404)
      const headers = new Headers({
        'content-type': file[2] === 'wav' ? 'audio/wav' : 'image/svg+xml; charset=utf-8',
        'cache-control': 'private, max-age=3600', vary: 'Cookie, Authorization',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      })
      if (url.searchParams.get('download') === '1')
        headers.set('content-disposition', `attachment; filename="${task.id}.${file[2]}"`)
      return new Response(media(task), { headers })
    }
    // @end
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
    // @module billing
    // 独立产品前台只读取当前账户权益与公开报价，不加载后台统计、活动历史或凭据。
    if (path === '/api/access' && product.lifetime && enabled('billing')) {
      check(!req.headers.has('authorization'), '需要浏览器会话', 403)
      const session = await sessionDigest(req)
      const s = await read(store, async q => {
        await q.identity({session})
        const user = sessionUser(q.s,session)
        await q.catalogPreview()
        if (user) await q.accessRights(await q.space(user.id))
        if (settingsEnabled(deployment)) await q.credentials()
      },{workspaces:[]})
      const user = sessionUser(s,session)
      env = await requestSettings(store,deployment,s)
      const data = view(s.domain,context(s,env,user))
      const plan = data.plans.find(p => p.id === product.lifetime!.id)
      const providers = publicProviders(s.domain,env)
      const sandboxMode = sandbox(env)
      return Response.json({
        user, operator:!!user && (user.role==='admin' || !!permissions(s,user)?.length),
        oauth:oauthNames(env), emailOtp:!!product.emailOtp && accountMail(env).mode!=='unavailable',
        sandbox:sandboxMode, plan:plan ?? null, order:data.lifetimeOrder, membership:data.membership,
        checkout:sandboxMode ? 'sandbox' : providers.creemOneTimePlans.includes(product.lifetime.id) ? 'creem' : null,
        site:publicPresentation(await readPresentation(store)),
      },{headers:{'cache-control':'private, no-store'}})
    }
    // @end
    check(path === '/api/state', '接口不存在', 404)
    check(!req.headers.has('authorization'), '令牌请使用 workspace.read', 403)
    const session = await sessionDigest(req)
    let account: { hasPassword:boolean; providers:string[] } | undefined
    const s = await read(store, async q => {
      await q.identity({ session }, true)
      const user = sessionUser(q.s, session)
      account = undefined
      if (user) {
        const rows = await q.repo.rows(sql`SELECT DISTINCT provider_id FROM identity_accounts WHERE user_id=${user.id} AND provider_id IN ('github','google') ORDER BY provider_id`)
        account = { hasPassword:!!q.s.passwords[user.id], providers:rows.map(r=>String(r.provider_id)) }
      }
      await q.repo.window?.global(user?.role === 'admin')
      if (settingsEnabled(deployment)) await q.credentials()
      const offset = Number(url.searchParams.get('offset'))
      await q.view(user?.id, user?.role === 'admin', true,
        Number.isInteger(offset) && Math.abs(offset) <= 840 ? offset * 60000 : 0)
    }, { workspaces: [] })
    const user = sessionUser(s, session)
    // @module affiliate
    if (user && enabled('affiliate') && !s.domain.referrals.length) {
      const referral = await ensureReferral(store, user.id)
      if (referral) s.domain.referrals.push(referral)
    }
    // @end
    env = await requestSettings(store, deployment, s)
    const agents = enabled('agents') ? s.agents : [] // @only agents
    const data = view(visible(s.domain), context(s, env, user))
    // 浏览器首屏已包含用户身份。逐项归属及流水关联编号由 my.* 分页查询提供。
    const summary = {
      // @module ai
      tasks: data.tasks.map(({ userId, finishedAt, style, ...item }) =>
        item.kind === 'image' || style !== 'alpine:3:4' ? { ...item, style } : item),
      // @end
      ledger: data.ledger.map(({ userId, sourceId, ...item }) => item), // @only billing
      submissions: data.submissions.map(({ body, ...item }) => item), // @only showcase
      notifications: data.notifications.map(({ id, read, title, createdAt }) => ({ id, read, title, createdAt })),
      timeline: data.timeline.map(({ id, body, createdAt }) => ({ id, body, createdAt })),
    }
    localizedResults('state',summary,requestLanguage(req))
    const presentation = await readPresentation(store)
    const site = publicPresentation(presentation)
    return Response.json({
      site, product: { ...product, brand: site.brand, brandZh: site.brandZh }, user, ...(account && {account}), permissions: permissions(s, user), sandbox: sandbox(env), oauth: oauthNames(env), accountMail: accountMail(env).mode, registration:registrationPolicy(env), googleOneTapClient:enabledOneTap(env),
      providers: publicProviders(s.domain, env),
      data: {
        ...data, ...summary,
        ...(!enabled('billing') && { plans: [] }), // @only billing
      },
      agents: agents.filter(v => v.userId === user?.id).map(publicAgent), // @only agents
      ...(user?.role === 'admin' && {
        admin: {
          ...(user.verified && (sandbox(env) || url.protocol === 'https:') && { listPageSize: presentation.listPageSize }),
          auth: { invitations:user.verified, resetPassword:user.verified && !!s.passwords[user.id] },
          settings: url.protocol === 'https:' ? settingsSummary(s, deployment, user,requestLanguage(req)) : undefined,
          roles: s.roleSummary,
        }
      }),
    })
  }
  check(req.method === 'POST', '不支持的请求方式', 405)
  let webhook = false
  webhook = /^\/api\/payments\/[a-z]+\/webhook$/.test(path) // @only billing
  const agent = req.headers.has('authorization')
  if (!webhook) {
    const source = req.headers.get('origin')
    check(source === origin || (agent && !source), '拒绝跨站请求', 403)
    check(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json', '请提交 JSON 数据', 415)
  }
  const identity = path.startsWith('/api/auth/')
  await throttle(store, (identity ? 'auth:' : 'post:') + address, identity ? 40 : 240)
  const authName = identity ? path.slice('/api/auth/'.length) : ''
  if (!identity && path !== '/api/admin/site-presentation') env = await requestSettings(store, deployment)
  else if (authName === 'otp/send' || authName === 'otp/verify') {
    await throttle(store,authName+':'+address,authName==='otp/send' ? 6 : 15)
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
  // @module billing
  let modelRequest = false
  modelRequest = path === '/api/ai/run' // @only ai
  if (path.startsWith('/api/payments/') || modelRequest) {
    check(enabled(modelRequest ? 'ai' : 'billing'), '该模块未启用', 403)
    check(!agent || webhook, '需要浏览器会话', 403)
    check(!sandbox(env) || path === '/api/payments/cancel', '沙盒不允许调用外部服务', 403)
    const session = await sessionDigest(req)
    if (!webhook) check(sessionUser(await read(store, q => q.identity({ session }), { workspaces: [] }), session), '请先登录', 401)
    return provider(req, env, (fn, target) => write(store, async q => {
      if (!webhook) await q.identity({ session })
      const user = webhook ? null : sessionUser(q.s, session)
      check(webhook || user, '请重新登录', 401)
      if (/^\/api\/payments\/(stripe|creem|paypal|alipay|wechat)\/refund$/.test(path)) check(user?.role === 'admin' && user.verified, '需要已验证的站点管理员', 403)
      await q.provider(user?.id, target)
    }, s => {
      const user = webhook ? null : sessionUser(s, session)
      check(webhook || user, '请重新登录', 401)
      const result = fn(s.domain, context(s, env, user))
      if (target.refundAudit) {
        const o = s.domain.orders.find(o => 'orderId' in target ? o.id === target.orderId : 'reference' in target && o.reference === target.reference)
        const p = o?.reference?.split(':', 1)[0] ?? 'unknown', proof = o?.stripeRefund ?? o?.checkout?.refund
        record(s, user?.id ?? 'system', p + '.refund.' + target.refundAudit, undefined,
          { orderId: o?.id, local: o?.status, channel: proof?.state, requested: !!proof?.request })
      } else if (!/^\/api\/payments\/(stripe|creem|paypal|alipay|wechat)\/refund$/.test(path)) record(s, user?.id ?? 'system', path)
      return result
    }, { workspaces: [] }), address)
  }
  // @end
  const body = await req.text()
  check(body.length <= 256 * 1024, '请求体过大', 413)
  let input: unknown
  try { input = JSON.parse(body) } catch { throw new HttpError(400, '请求体无法解析') }
  check(object(input), '请提交 JSON 对象')
  if (enabled('ai') && path === '/api/ai/stream') return chatStream(store, env, req, input.taskId, defer) // @only ai
  if (path === '/api/admin/site-presentation') {
    check(sandbox(env) || url.protocol === 'https:', '需要 HTTPS', 403)
    return Response.json(await siteEditor(store, req, input))
  }
  if (path === '/api/admin/settings/test') return Response.json(await probeSettingDraft(store,deployment,req,input))
  if (path === '/api/admin/settings') return Response.json(await changeSetting(store, deployment, req, input))
  if (identity) {
    check(!agent, '身份接口不接受令牌', 403)
    return auth(store, env, req, authName, input)
  }
  if (path === '/api/mcp') return mcp(store, env, req, input) // @only agents
  check(path.startsWith('/api/actions/'), '接口不存在', 404)
  return Response.json(await action(store, env, req, path.slice('/api/actions/'.length), input,
    req.headers.get('idempotency-key'), req.headers.get('x-preview') === 'true'))
}

export function createApi(db: RelationalDb, env: Settings, options: { files?: FileStores; defer?: (task: Promise<void>) => void } = {}) {
  const { files = {}, defer } = options
  env={...env,fileReadChecks:Object.fromEntries(Object.entries(files).filter(([,storage])=>!!storage).map(([key,storage])=>
    [key,async()=>{ await storage.get(crypto.randomUUID()) }]))}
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
      response = Response.json({ error: errorText(known ? error.message : '服务暂时不可用',language,known ? Number(error.status):500) }, { status: known ? Number(error.status) : 500 })
    }
    if (enabled('agents')) await finishCredentialUsage(store,req).catch(()=>console.warn('Credential usage timestamp unavailable')) // @only agents
    if (!response.headers.has('cache-control')) response.headers.set('cache-control', 'no-store')
    response.headers.set('x-content-type-options', 'nosniff')
    return response
  }
}

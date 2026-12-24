import { authReturn } from '../auth-return.ts'
import { siteCookieName } from '../contracts/site-origin.ts'
import { googleFixture } from '../../tests/google-identity.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled } from '../product.ts'
import { sql } from 'drizzle-orm'
import { reconcileModules, write } from './db/select.ts'
import { backup, snapshot, verify } from './backup.ts'
import { createApi } from './api.ts'
import { fixture, read, origin, person, other, restrictedLists, identityTestConfig } from './fixtures.ts'

test('邮箱验证、重置、旧会话与一次性令牌', async () => {
  const { db, execute, register } = await fixture()
  const account = await register()
  const tokenOf = (url: string) => new URL(url, origin).searchParams.get('token')
  const verify = () => execute('auth/verify', { token: tokenOf(account.previewUrl) })
  assert.equal((await verify()).status, 200)
  assert.equal((await verify()).status, 400)
  assert.equal((await (await execute('state', undefined, account.headers)).json()).user.verified, true)
  const forgot = await (await execute('auth/forgot', { email: person.email })).json()
  const token = tokenOf(forgot.previewUrl)!
  const password = 'ChangedSecret1234'
  const reset = () => execute('auth/reset', { password, token })
  assert.equal((await reset()).status, 200)
  assert.equal((await reset()).status, 400)
  assert.equal((await (await execute('state', undefined, account.headers)).json()).user, null)
  assert.equal((await execute('auth/login', person)).status, 401)
  assert.equal((await execute('auth/login', { ...person, password })).status, 200)
  const body = JSON.stringify(await snapshot(db))
  for (const raw of [person.password, password, token, account.headers.cookie.split('=')[1]]) assert(!body.includes(raw))
  assert.equal((await createApi(db, {})(new Request(origin + '/api/state'))).status, 503)
})

test('生产管理员需验证，环境配置变更即时撤销权限，密钥保持私有', async t => {
  let url = ''
  const env = { APP_URL: origin, ADMIN_EMAIL: person.email, EMAIL_FROM: 'test@example.org', RESEND_API_KEY: 'private-key' }
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    if (input.endsWith('/emails')) url = JSON.parse(String(init.body)).text.split('\n')[1]
    return Response.json({})
  })
  const { db, register, execute } = await fixture(env)
  const { headers, user, previewUrl } = await register()
  assert.equal(user.role, 'user')
  assert.equal(previewUrl, undefined)
  assert.equal((await execute('actions/service.test', { id: 'email' }, headers)).status, 403)
  const token = new URL(url).searchParams.get('token')
  assert.equal((await execute('auth/verify', { token })).status, 403)
  assert.equal((await execute('auth/verify', { token }, headers)).status, 200)
  const state = await (await execute('state', undefined, headers)).json()
  assert.equal(state.user.role, 'admin')
  assert(!JSON.stringify(state).includes(env.RESEND_API_KEY))
  assert.equal((await execute('actions/service.test', { id: 'email' }, headers)).status, 200)
  const api = createApi(db, { ...identityTestConfig, ...env, ADMIN_EMAIL: other.email })
  assert.equal((await (await api(new Request(origin + '/api/state', { headers }))).json()).user, null)
  const login = await api(new Request(origin + '/api/auth/login', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(person),
  }))
  assert.equal((await login.json()).user.role, 'user')
})

test('角色变更撤销会话，停用阻止登录，所有者受保护', async () => {
  const { execute, register } = await fixture()
  const owner = await register()
  const user = await register(other)
  const update = (input: object, headers = owner.headers) => execute('actions/user.update', input, headers)
  assert.equal((await update({ id: user.user.id, role: 'admin' }, user.headers)).status, 403)
  assert.equal((await update({ id: owner.user.id, disabled: true })).status, 403)
  assert.equal((await update({ id: user.user.id, role: 'admin' })).status, 200)
  assert.equal((await (await execute('state', undefined, user.headers)).json()).user, null)
  assert.equal((await (await execute('auth/login', other)).json()).user.role, 'admin')
  assert.equal((await update({ id: user.user.id, disabled: true })).status, 200)
  assert.equal((await execute('auth/login', other)).status, 403)
  assert.equal((await update({ id: user.user.id, disabled: false, role: 'user' })).status, 200)
  assert.equal((await (await execute('auth/login', other)).json()).user.role, 'user')
})

test('OAuth 回调校验状态、通过供应商已验证邮箱登录', async t => {
  const { db, execute } = await fixture({ GOOGLE_CLIENT_ID: 'public', GOOGLE_CLIENT_SECRET: 'private', BETTER_AUTH_URL: origin })
  t.after(()=>db.close())
  const begin=async (target='') => {
    const r=await execute('auth/oauth/google?lang=zh'+(target?'&callbackUrl='+encodeURIComponent(target):''))
    assert.equal(r.status,302,await r.clone().text())
    const go=new URL(r.headers.get('location')!)
    assert.equal(go.origin,'https://accounts.google.com')
    assert.equal(go.searchParams.get('redirect_uri'),origin+'/api/identity/callback/google')
    return { state:go.searchParams.get('state')!, cookie:r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ') }
  }
  const provider=googleFixture('public',person.email)
  let accept=false;const outbound:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:RequestInfo|URL,init?:RequestInit)=>{
    const req=new Request(url,init);outbound.push(req.url)
    if(req.url==='https://oauth2.googleapis.com/token')
      return accept?Response.json({access_token:'only-on-server',token_type:'Bearer',expires_in:300,id_token:provider.issue()}):new Response(null,{status:503})
    if(req.url==='https://www.googleapis.com/oauth2/v3/certs')return Response.json({keys:[provider.key]})
    throw new Error('unexpected external request')
  })
  const fail=async (source:{state:string;cookie:string},query:URLSearchParams) => {
    const r=await execute('identity/callback/google?'+query,undefined,{cookie:source.cookie})
    assert.equal(r.status,302);assert.equal(r.headers.get('location'),'/zh/login?error=oauth')
    assert(!r.headers.getSetCookie().some(v=>v.includes('better-auth.session_token=')))
    assert.equal(await r.text(),'')
  }
  const fallback=await begin('/zh/billing?order=t_01&token=discard')
  const error=await execute('identity/callback/google?'+new URLSearchParams({state:fallback.state,error:'access_denied'}),undefined,{cookie:fallback.cookie})
  assert.equal(error.headers.get('location'),'/zh/login?error=oauth&callbackUrl=%2Fbilling%3Forder%3Dt_01')
  const a=await begin();await fail(a,new URLSearchParams({state:a.state,error:'access_denied'}))
  const b=await begin();await fail(b,new URLSearchParams({code:'local-code',state:'wrong'}))
  assert.equal(outbound.length,0)
  const c=await begin();await fail(c,new URLSearchParams({code:'local-code',state:c.state}))
  assert.ok(outbound.includes('https://oauth2.googleapis.com/token'))
  assert.equal((await snapshot(db)).users.length,0)
  accept=true
  const d=await begin()
  const response=await execute('identity/callback/google?'+new URLSearchParams({code:'local-code',state:d.state}),undefined,{cookie:d.cookie})
  assert.equal(response.headers.get('location'),'/zh/')
  assert(response.headers.getSetCookie().some(v=>v.startsWith('__Secure-better-auth.session_token=')))
  for (const [path,dest] of [['/zh/billing?checkout=ord_a&token=private','/zh/billing?checkout=ord_a'],
    ['/pricing','/zh/pricing'],['//outside.invalid','/zh/'],['/zh/login','/zh/']]) {
    const next=await begin(path)
    const callback=await execute('identity/callback/google?'+new URLSearchParams({code:'local-code',state:next.state}),undefined,{cookie:next.cookie})
    assert.equal(callback.headers.get('location'),dest)
  }
  const rows = await snapshot(db)
  assert.equal(rows.workspaces.length, 1)
  assert.equal(rows.workspaces[0].kind, 'personal')
  assert.equal(rows.workspace_members[0].role, 'owner')
  assert.equal(rows.workspaces[0].owner_user_id, rows.users[0].id)
  if (enabled('billing')) assert.equal(rows.credit_batches[0].workspace_id, rows.workspaces[0].id)
})

test('跨站写入与邮箱限流', async () => {
  const { execute } = await fixture()
  const path = 'auth/forgot'
  assert.equal((await execute(path, other, { origin: 'https://example.org' })).status, 403)
  for (let i = 0; i < 4; i++) assert.equal((await execute(path, other)).status, 200)
  assert.equal((await execute(path, other)).status, 429)
})

test('事务通知跨实例互斥、重试与签名，仅投递最小字段', async t => {
  const { flush } = await import('./outbox.ts')
  const { createHmac } = await import('node:crypto')
  const env = { NOTIFY_WEBHOOK_URL: 'https://example.invalid/events', NOTIFY_SECRET: 'only-test-key' }
  const { store, register } = await fixture(env)
  const bodies: string[] = []
  const mock = t.mock.method(globalThis, 'fetch', async (_input: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    const body = String(init.body)
    const timestamp = headers.get('x-tenon-timestamp')
    const expected = createHmac('sha256', env.NOTIFY_SECRET).update(timestamp + '.' + body).digest('hex')
    assert.equal(headers.get('x-tenon-signature'), 'sha256=' + expected)
    assert.deepEqual(Object.keys(JSON.parse(body)).sort(),
      ['aggregateId', 'eventId', 'eventType', 'occurredAt', 'version', 'workspaceId'])
    bodies.push(body)
    return new Response(null, { status: bodies.length === 1 ? 503 : 204 })
  })
  const { user } = await register()
  const tick = () => flush(store, env)
  await Promise.all([tick(), tick(), tick()])
  assert.equal(mock.mock.callCount(), 1)
  const failed = (await read(store)).deliveries[0]
  const saved = await snapshot(store)
  const payload = JSON.parse(String(saved.outbox_deliveries[0].payload_json))
  assert.ok(payload.eventId)
  assert.deepEqual(payload, { eventId: payload.eventId, eventType: 'auth.register', workspaceId: saved.workspaces[0].id,
    aggregateId: user.id, occurredAt: user.createdAt, version: 1 })
  assert.deepEqual(JSON.parse(bodies[0]), payload)
  assert.equal(failed.lastError, 'HTTP 503')
  assert.equal(failed.attempts, 1)
  await tick()
  assert.equal(mock.mock.callCount(), 1)
  await write(store, async q => { q.s.deliveries = await q.repo.list("outboxDeliveries", sql``) }, s => { s.deliveries[0].nextAt = 0 })
  await tick()
  assert.equal(mock.mock.callCount(), 2)
  assert.equal(bodies[0], bodies[1])
  assert.equal((await read(store)).deliveries[0].status, 'sent')
})

test('升级前的空载荷投递仍使用原编号和签名正文', async t => {
  const { flush } = await import('./outbox.ts')
  const env = { NOTIFY_WEBHOOK_URL: 'https://example.invalid/events', NOTIFY_SECRET: 'test' }
  const { db, store } = await fixture(env)
  t.after(() => db.close())
  const legacy = { id: crypto.randomUUID(), operation: 'ticket.open', createdAt: Date.now() }
  await write(store, async () => {}, s => s.deliveries.push({
    ...legacy, channel: 'webhook', attempts: 0, status: 'pending', nextAt: 0,
  }))
  const mock = t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.deepEqual(JSON.parse(String(options.body)), legacy)
    return new Response(null, { status: 204 })
  })
  await flush(store, env)
  assert.equal(mock.mock.callCount(), 1)
  assert.equal((await read(store)).deliveries[0].status, 'sent')
})

test('关系存储仅保留改密慢哈希，幂等重试不重复执行', async t => {
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  const account = await register()
  const headers = { ...account.headers, 'idempotency-key': 'rotate-password' }
  const input = { password: person.password, newPassword: crypto.randomUUID() }
  for (let i = 0; i < 2; i++) assert.equal((await execute('actions/account.password', input, headers)).status, 200)
  assert.equal((await execute('actions/account.password', { ...input, newPassword: crypto.randomUUID() }, headers)).status, 409)
  const rows = await snapshot(db)
  assert.equal(rows.idempotency_receipts.length, 1)
  assert.match(String(rows.idempotency_receipts[0].hash), /^v1\$[a-f0-9]{64}\$[a-f0-9]{64}$/)
  assert.equal(rows.verification_codes.length, 0)
  assert(!JSON.stringify(rows).includes(input.newPassword))
})

test('管理列表独立授权、分页、搜索转义和敏感列隔离', async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const list = async (op: string, args = {}, headers = owner.headers) => {
    const res = await execute('actions/' + op, args, headers)
    assert.equal(res.status, 200, op)
    return res.json()
  }
  const machine = enabled('agents')
    ? { authorization: 'Bearer ' + (await list('agent.create', { name: '查询组', scopes: ['agent.list'] })).token }
    : undefined
  for (const op of restrictedLists) {
    assert.equal((await execute('actions/' + op, {})).status, 401, op)
    assert.equal((await execute('actions/' + op, {}, member.headers)).status, 403, op)
    if (machine) assert.equal((await execute('actions/' + op, {}, machine)).status, op === 'agent.list' ? 200 : 403, op)
    assert.equal((await execute('actions/' + op, { limit: 101 }, owner.headers)).status, 400, op)
    const page = await list(op, { limit: 1 })
    assert.equal(page.items.length, Math.min(1, page.total))
  }
  if (enabled('billing')) {
    const { codes } = await list('redeem.create', { limit: 3, amount: 15, days: 1, count: 12 })
    const first = await list('redeem.list', { limit: 7 })
    const second = await list('redeem.list', { limit: 7, offset: 7 })
    assert.equal(first.total, 12)
    assert.equal(second.total, 12)
    assert.deepEqual([first.items.length, second.items.length], [7, 5])
    assert.deepEqual([...first.items, ...second.items].map(v => v.code).sort(), codes.sort())
    assert.equal((await list('redeem.list', { query: codes[0].toLowerCase() })).items[0].limit, 3)
    assert.equal((await list('redeem.list', { query: '%' })).total, 0)
    const state = await (await execute('state', undefined, owner.headers)).json()
    assert(!JSON.stringify(state).includes(codes[0]))
  }
  if (machine) {
    const agents = await list('agent.list', { status: 'active' }, machine)
    assert.equal(agents.total, 1)
    for (const key of ['digest', 'token', 'email']) assert(!(key in agents.items[0]))
    assert.equal((await list('agent.list', { status: 'revoked' })).total, 0)
  }
  await write(db, async () => {}, s => {
    for (const status of ['pending', 'failed', 'sent'] as const) s.deliveries.push({
      id: crypto.randomUUID(), operation: 'auth.register', channel: 'local', attempts: 1, nextAt: 0, status,
      lease: 'private', createdAt: Date.now(),
    })
  })
  const deliveries = await list('delivery.list', { query: 'LOCAL', status: 'failed' })
  assert.equal(deliveries.total, 1)
  assert(!('lease' in deliveries.items[0]) && !('payload' in deliveries.items[0]))
  const state = await (await execute('state', undefined, owner.headers)).json()
  assert.equal(state.data.admin.overview.deliveries, 1)
  if (machine) assert.equal(state.agents.length, 1)
  const adminFields = ['funnel', 'overview']
  adminFields.push('plans') // @only billing
  assert.deepEqual(Object.keys(state.data.admin).sort(), adminFields)
  assert.deepEqual(Object.keys(state.admin).sort(), ['auth', 'roles'])
  assert.equal((await execute('admin/services')).status, 401)
  assert.equal((await execute('admin/services', undefined, member.headers)).status, 403)
  if (machine) assert.equal((await execute('admin/services', undefined, machine)).status, 403)
  const inventory = await execute('admin/services', undefined, owner.headers)
  assert.equal(inventory.status, 200)
  assert.equal(inventory.headers.get('cache-control'), 'no-store')
  const services = await inventory.json()
  assert(services.some((item: {id: string}) => item.id === 'email'))
  assert(services.every((item: object) => Object.keys(item).sort().join(',') === 'configured,id,name,testable'))
})

test('登录只保留十个会话，退出立即撤销当前会话', async t => {
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  const first = await register()
  let cookie = ''
  for (let i = 0; i < 10; i++) {
    const login = await execute('auth/login', person)
    assert.equal(login.status, 200)
    cookie = login.headers.get('set-cookie')!.split(';')[0]
  }
  assert.equal(Number((await db.unit(t=>t.rows(sql`SELECT COUNT(*) AS n FROM identity_sessions`)))[0].n), 10)
  const who = async (headers: Record<string, string>) => (await (await execute('state', undefined, headers)).json()).user
  assert.equal(await who(first.headers), null)
  assert.equal((await who({ cookie })).id, first.user.id)
  const logout = await execute('auth/logout', {}, { cookie })
  assert.equal(logout.status, 200)
  assert.match(logout.headers.get('set-cookie')!, /Max-Age=0/)
  assert.equal(await who({ cookie }), null)
  assert.equal(Number((await db.unit(t=>t.rows(sql`SELECT COUNT(*) AS n FROM identity_sessions`)))[0].n), 9)
})

test('公开接口、个人历史与权限组授权范围一致', async t => {
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  const owner = await register()
  const member = await register(other)
  const sitemap = await createApi(db, { TENON_SANDBOX: 'true' })(new Request(origin + '/sitemap.xml'))
  assert.equal(sitemap.status, 200)
  const xml = await sitemap.text()
  assert.ok(xml.includes(origin + '/privacy'))
  assert.ok(!xml.includes('/settings'))
  const schema = await (await execute('openapi.json')).json()
  const operations = async () => (await (await execute('operations', undefined, member.headers)).json())
    .map((op: { name: string }) => op.name)
  for (const op of ['my.notifications', 'my.timeline']) {
    assert.ok(schema.paths['/api/actions/' + op])
    assert.ok((await operations()).includes(op))
    const path = 'actions/' + op
    assert.equal((await execute(path, {})).status, 401)
    assert.equal((await execute(path, { userId: owner.user.id }, member.headers)).status, 400)
    const page = await (await execute(path, {}, member.headers)).json()
    assert.equal(page.total, op === 'my.timeline' || enabled('billing') ? 1 : 0)
    assert.ok(page.items.every((row: { userId: string }) => row.userId === member.user.id))
  }
  const scopes = ['admin.users']
  const save = { name: '用户查询', scopes }
  assert.equal((await execute('actions/role.save', save, member.headers)).status, 403)
  const role = await (await execute('actions/role.save', save, owner.headers)).json()
  assert.ok(role.id)
  assert.ok(!(await operations()).includes('admin.users'))
  const assign = { ...role, userId: member.user.id, assigned: true }
  assert.equal((await execute('actions/role.assign', assign, owner.headers)).status, 200)
  assert.equal((await execute('actions/role.assign', assign, owner.headers)).status, 409)
  assert.deepEqual((await (await execute('state', undefined, member.headers)).json()).permissions, scopes)
  assert.ok((await operations()).includes('admin.users'))
  const page = await (await execute('actions/admin.users', { query: other.email }, member.headers)).json()
  assert.equal(page.total, 1)
  assert.equal(page.items[0].id, member.user.id)
  assert.ok(!('email' in page.items[0]))
  assert.equal((await execute('actions/audit.list', {}, member.headers)).status, 403)
})

test('重复补齐模块不改变已有数据，两种备份范围都包含全部安装表', async t => {
  const { db, register } = await fixture()
  t.after(() => db.close())
  await register()
  await reconcileModules(db)
  const before = await snapshot(db)
  assert.deepEqual(await reconcileModules(db), { billingSeeded: false, referralsBackfilled: 0, remainingReferrals: 0 })
  assert.deepEqual(await snapshot(db), before)
  const password = crypto.randomUUID()
  for (const scope of ['all', 'installed'] as const) {
    const archive = verify(await backup(db, password, { scope }), password)
    assert.equal(archive.scope, scope)
    assert.deepEqual(archive.tables, JSON.parse(JSON.stringify(before)))
    assert.deepEqual(archive.retained, scope === 'all' ? {} : undefined)
  }
})

test('分别委派同期群和期间汇总，不授予订单/账务写权或再分配能力',{skip:!enabled('billing')},async t=>{
  const {db,register,execute}=await fixture();t.after(()=>db.close())
  const owner=await register(), analyst=await register(other)
  const send=(name:string,input:object={},session=owner.headers)=>execute('actions/'+name,input,session)
  const subject={start:'2026-01-01',end:'2026-01-07',zone:'UTC'}
  const c=await send('role.save',{name:'Analytics',scopes:['billing.signupCohorts']})
  assert.equal(c.status,200,await c.clone().text())
  const {id,revision}=await c.json()
  assert.equal((await send('role.assign',{id,revision,userId:analyst.user.id,assigned:true})).status,200)
  assert.equal((await send('billing.signupCohorts',{...subject,days:7},analyst.headers)).status,200)
  assert.equal((await send('billing.periodReport',subject,analyst.headers)).status,403)
  assert.equal((await send('billing.orders',{},analyst.headers)).status,403)
  assert.equal((await send('role.save',{name:'Forbidden',scopes:['billing.periodReport']},analyst.headers)).status,403)
  assert.equal((await send('role.save',{name:'Out of bounds',scopes:['billing.settings']})).status,400)
  await db.atomic([{query:sql`UPDATE roles SET scopes_json=${JSON.stringify(['billing.signupCohorts','old.unavailable'])} WHERE id=${id}`,expected:1}])
  const outsider=await register({...other,email:'outsider@example.org'})
  assert.equal((await send('role.assign',{id,revision:revision+1,userId:outsider.user.id,assigned:true})).status,400)
  assert.equal((await send('billing.signupCohorts',{...subject,days:7},outsider.headers)).status,403)
  assert.equal((await send('role.assign',{id,revision:revision+1,userId:analyst.user.id,assigned:false})).status,200)
  assert.equal((await send('billing.signupCohorts',{...subject,days:7},analyst.headers)).status,403)
  const report=await (await send('role.save',{name:'Reports',scopes:['billing.periodReport']})).json()
  assert.equal((await send('role.assign',{...report,userId:analyst.user.id,assigned:true})).status,200)
  assert.equal((await send('billing.periodReport',subject,analyst.headers)).status,200)
  assert.equal((await send('billing.signupCohorts',{...subject,days:7},analyst.headers)).status,403)
})

test('回环地址不同端口的注册会话可以并存，不互认也不覆盖', async t => {
  const { db } = await fixture()
  t.after(() => db.close())
  const api = createApi(db, {TENON_SANDBOX:'true', BETTER_AUTH_SECRET:crypto.randomUUID()})
  async function sign(port:number,email:string) {
    const origin='http://127.0.0.1:'+port
    const response=await api(new Request(origin+'/api/auth/register',{method:'POST',
      headers:{origin,'content-type':'application/json'},body:JSON.stringify({...person,email})}))
    assert.equal(response.status,200)
    const value=response.headers.getSetCookie().find(v=>v.includes('better-auth.session_token='))!
    assert.ok(value.startsWith('tenon-'+port+'-better-auth.session_token='))
    return value.split(';')[0]
  }
  const first=await sign(4101,person.email), second=await sign(4102,other.email)
  const read=async(port:number,cookie:string)=>(await (await api(new Request('http://127.0.0.1:'+port+'/api/state',{headers:{cookie}}))).json()).user
  assert.equal(await read(4101,second),null)
  assert.equal((await read(4101,first+'; '+second)).email,person.email)
  assert.equal((await read(4102,first+'; '+second)).email,other.email)
})

test('仅允许站内返回路径，过滤认证循环与敏感查询参数', () => {
  for(const path of ['https://outside.invalid','//outside.invalid','/zh//outside.invalid','/\\outside.invalid','/%2fexample','/zh/../login','/zh/reset?token=secret','/verify','/api/auth/logout','/_serverFn/x','/login?callbackUrl=/pricing'])
    assert.equal(authReturn(path),undefined,path)
  assert.equal(authReturn('/zh/support?ticket=T_1&token=x&ref=bad'),'/support?ticket=T_1')
  assert.equal(authReturn('/billing?order=O-123&email=test'),'/billing?order=O-123')
  assert.equal(authReturn('/zh/'),'/')
  assert.equal(siteCookieName(new URL('https://site.example:9000'),'better-auth'),'better-auth')
  assert.equal(siteCookieName(new URL('https://localhost:4511'),'__Secure-better-auth.session_token'),'__Secure-tenon-4511-better-auth.session_token')
})

test('邮箱登录只返回会话，验证码不可复用，普通用户可销毁身份并重新注册', async t=>{
  const { product } = await import('../product.ts')
  const prior={emailOtp:product.emailOtp,selfServiceDeletion:product.selfServiceDeletion}
  Object.assign(product,{emailOtp:true,selfServiceDeletion:true})
  t.after(()=>{Object.assign(product,prior)})
  const { db, execute, register } = await fixture()
  t.after(()=>db.close())
  const admin=await register()
  assert.equal((await execute('auth/delete',{email:person.email},admin.headers)).status,409)
  const email=other.email
  const sent=await execute('auth/otp/send',{email})
  assert.equal(sent.status,200,await sent.clone().text())
  const otp=(await sent.json()).previewCode
  assert.match(otp,/^\d{6}$/)
  assert.equal((await execute('auth/otp/send',{email})).status,429)
  const login=await execute('auth/otp/verify',{email,otp})
  assert.equal(login.status,200,await login.clone().text())
  const result=await login.json()
  assert.equal(result.token,undefined)
  assert.equal(result.user.verified,true)
  const headers={cookie:login.headers.getSetCookie().find(h=>h.includes('session_token='))!.split(';')[0]}
  assert.ok(!(await execute('auth/otp/verify',{email,otp})).ok)
  assert.equal((await execute('auth/delete',{email:person.email},headers)).status,403)
  const deleted=await execute('auth/delete',{email},headers)
  assert.equal(deleted.status,200,await deleted.clone().text())
  assert.equal((await (await execute('state',undefined,headers)).json()).user,null)
  const next=await register(other)
  assert.notEqual(next.user.id,result.user.id)
})

test('正式邮箱验证码通过账户邮件发送，不在响应暴露验证码', async t=>{
  const { product } = await import('../product.ts')
  const prior=product.emailOtp
  product.emailOtp=true
  t.after(()=>{product.emailOtp=prior})
  const {db,execute}=await fixture({EMAIL_FROM:'noreply@example.org',EMAIL_REPLY_TO:'support@example.org',
    RESEND_API_KEY:'test-fixture',ADMIN_EMAIL:person.email})
  t.after(()=>db.close())
  let otp=''
  t.mock.method(globalThis,'fetch',async(url:string,options:RequestInit)=>{
    assert.equal(String(url),'https://api.resend.com/emails')
    const body=JSON.parse(String(options.body))
    assert.equal(body.reply_to,'support@example.org')
    otp=body.text.match(/\b\d{6}\b/)[0]
    return Response.json({id:'sent'})
  })
  const email=person.email
  const sent=await execute('auth/otp/send',{email})
  assert.equal(sent.status,200,await sent.clone().text())
  assert.deepEqual(await sent.json(),{ok:true})
  assert.ok(otp)
  const result=await execute('auth/otp/verify',{email,otp})
  assert.equal(result.status,200,await result.clone().text())
  assert.equal((await result.json()).user.role,'admin')
})

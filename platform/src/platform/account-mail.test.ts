import assert from 'node:assert/strict'
import { test } from 'node:test'
import { services } from './admin.ts'
import { oauthNames } from './model.ts'
import { enabledOneTap } from './identity/control.ts'
import { flush } from './outbox.ts' // @only support
import { requestLanguage, systemText, localizedResults } from './request-locale.ts'
import { accountMail, mailTemplate } from './account-mail.ts'
import { createApi } from './api.ts'
import { write } from './db/select.ts'
import { fixture, origin, person, other, identityTestConfig } from './fixtures.ts'
import { publicPageData } from './seo.ts'
import { sql } from 'drizzle-orm'

const configured = { ...identityTestConfig, APP_URL: origin, EMAIL_FROM: 'Test Site <test@example.org>', RESEND_API_KEY: 'fake-key-123' }
const unavailable = { ...configured, RESEND_API_KEY: '' }

test('account mail checks configuration locally and conservatively', () => {
  assert.equal(accountMail(configured).mode, 'configured')
  const options={...configured,GOOGLE_CLIENT_ID:'fixture-client',GOOGLE_CLIENT_SECRET:'fixture',GOOGLE_ONE_TAP:'true'}
  for(const candidate of [{...options,APP_URL:undefined},{...options,BETTER_AUTH_URL:undefined},options]) {
    assert.deepEqual(oauthNames(candidate),['google'])
    assert.equal(enabledOneTap(candidate),'fixture-client')
    assert.equal(services(candidate).find(s=>s.id==='google')?.configured,true)
    assert.equal(accountMail(candidate).mode,'configured')
  }
  for(const candidate of [{...options,BETTER_AUTH_URL:'https://other.invalid'}, {...options,APP_URL:origin+'/path'}]){
    assert.deepEqual(oauthNames(candidate),[])
    assert(!enabledOneTap(candidate))
    assert.equal(services(candidate).find(s=>s.id==='google')?.configured,false)
    assert.equal(accountMail(candidate).mode,'unavailable')
  }
  assert.equal(accountMail({ TENON_SANDBOX: 'true' }).mode, 'sandbox')
  for (const APP_URL of ['', 'garbage', 'http://example.org', 'https://example.org/sub', 'https://example.org/?', 'https://a@localhost', 'https://example.org/#']) {
    assert.equal(accountMail({ ...configured, APP_URL }).mode, 'unavailable', APP_URL)
  }
  for (const EMAIL_FROM of [' ', 'sender', 'Sender <foo@localhost>', 'a@x.test,b@y.test', 'Name\r\n <test@example.org>']) {
    assert.equal(accountMail({ ...configured, EMAIL_FROM }).mode, 'unavailable', EMAIL_FROM)
  }
  assert.equal(accountMail({ ...configured, RESEND_API_KEY: 'invalid key' }).mode, 'unavailable')
  for (const EMAIL_REPLY_TO of ['bad', 'Sender <a@example.org>', 'a@x.test,b@y.test', 'a@x.test\r\n']) {
    assert.equal(accountMail({ ...configured, EMAIL_REPLY_TO }).mode, 'unavailable', EMAIL_REPLY_TO)
  }
  const withReply = accountMail({ ...configured, EMAIL_REPLY_TO: 'support@example.org' })
  assert.equal(withReply.mode, 'configured')
  assert.equal(withReply.replyTo, 'support@example.org')
})

test('sendMail forwards EMAIL_REPLY_TO as reply_to for Resend and replyTo for Cloudflare', async t => {
  const { sendMail } = await import('./account-mail.ts')
  const content = mailTemplate({ brand: 'Site', brandZh: '' }, 'en', 'verify', new URL('https://example.org/verify'))
  const resendBodies: Record<string, unknown>[] = []
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    resendBodies.push(JSON.parse(String(init.body)))
    return new Response(null, { status: 202 })
  })
  const resendConfig = accountMail({ ...configured, EMAIL_REPLY_TO: 'support@example.org' })
  assert.equal(resendConfig.mode, 'configured')
  assert.equal(await sendMail(resendConfig, 'user@example.org', content), true)
  assert.equal(resendBodies[0].reply_to, 'support@example.org')

  const cfMessages: Record<string, unknown>[] = []
  const EMAIL = {
    send: async (message: unknown) => {
      cfMessages.push(message as Record<string, unknown>)
      return { messageId: 'msg_1' }
    },
  }
  const cfConfig = accountMail({
    ...configured,
    EMAIL_PROVIDER: 'cloudflare',
    EMAIL,
    RESEND_API_KEY: '',
    EMAIL_REPLY_TO: 'support@example.org',
  })
  assert.equal(cfConfig.mode, 'configured')
  assert.equal(await sendMail(cfConfig, 'user@example.org', content), true)
  assert.equal(cfMessages[0].replyTo, 'support@example.org')
})

test('account mail changes affect issuance without invalidating existing tokens or ordinary login', async t => {
  const links: URL[] = []
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.resend.com/emails')
    links.push(new URL(JSON.parse(String(init.body)).text.split('\n')[1]))
    return new Response(null, { status: 202 })
  })
  const env = { ...configured, ADMIN_EMAIL: person.email }
  const { db, register, execute } = await fixture(env)
  t.after(() => db.close())
  const owner = await register()
  assert.equal(owner.previewUrl, undefined)
  assert.equal(owner.user.verified, false)
  assert.equal(owner.user.role, 'user')
  const state = await (await execute('state')).json()
  assert.equal(state.accountMail, 'configured')
  assert.ok(!JSON.stringify(state).includes(configured.RESEND_API_KEY))
  const account = await register(other)
  await execute('auth/forgot', { email: other.email })
  const off = createApi(db, { ...unavailable, ADMIN_EMAIL: person.email })
  const send = (path: string, data?: object, headers: Record<string, string> = {}) =>
    off(new Request(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET', headers: { origin, 'content-type': 'application/json', ...headers },
      body: data && JSON.stringify(data),
    }))
  assert.equal((await (await send('state')).json()).accountMail, 'unavailable')
  assert.equal((await publicPageData(new URL(origin + '/login'), db, unavailable)).state.accountMail, 'unavailable')
  assert.equal((await send('auth/register', { ...person, email: 'new@example.org' })).status, 200)
  assert.deepEqual(await (await send('auth/forgot', { email: other.email })).json(), { ok: true })
  assert.deepEqual(await (await send('auth/resend', {}, owner.headers)).json(), { ok: true })
  assert.equal(mock.mock.callCount(), 3)
  const verify = { token: links[0].searchParams.get('token') }
  assert.equal((await send('auth/verify', verify)).status, 403)
  assert.equal((await send('auth/verify', verify, owner.headers)).status, 200)
  assert.equal((await send('auth/resend', {}, owner.headers)).status, 400)
  assert.equal((await (await send('state', undefined, owner.headers)).json()).user.role, 'admin')
  assert.equal((await send('auth/reset', { token: links[2].searchParams.get('token'), password: 'Changed-Password-ABC' })).status, 200)
  assert.equal((await send('auth/login', { email: other.email, password: 'Changed-Password-ABC' })).status, 200)
  assert.equal((await (await send('state', undefined, account.headers)).json()).user, null)
})

test('production forgot response is uniform for enabled, disabled, unknown and provider failures', async t => {
  let status = 202
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    if (!status) throw Error('simulated network failure')
    return new Response(null, { status })
  })
  const { db, store, register, execute } = await fixture(configured)
  t.after(() => db.close())
  await register()
  const disabled = await register(other)
  await write(store, q => q.users(sql`WHERE id=${disabled.user.id}`, true), s => { s.disabled[disabled.user.id] = Date.now() })
  const forgot = async (email: string) => {
    const reply = await execute('auth/forgot', { email })
    assert.equal(reply.status, 200)
    assert.deepEqual(await reply.json(), { ok: true })
  }
  await forgot(person.email)
  status = 500
  await forgot(person.email)
  status = 0
  await forgot(person.email)
  await forgot(other.email)
  await forgot('unknown@example.org')
  assert.equal(mock.mock.callCount(), 5)
})

test('accepted then failed resend leaves the delivered link usable once; competing consumption wins over delayed acceptance', async t => {
  const tokens: string[] = []
  let status = 202
  let release: undefined | (() => void)
  let entered!: () => void
  const pending = new Promise<void>(r => { entered = r })
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    tokens.push(new URL(JSON.parse(String(init.body)).text.split('\n')[1]).searchParams.get('token')!)
    if (status === 0) { entered(); await new Promise<void>(r => { release = r }) }
    return new Response(null, { status: status || 202 })
  })
  const { db, execute, register } = await fixture(configured)
  t.after(() => db.close())
  const account = await register()
  status = 503
  const resend = await execute('auth/resend', {}, account.headers)
  assert.deepEqual(await resend.json(), { ok: true, mailAccepted: false })
  assert.equal((await execute('auth/verify', { token: tokens[1] })).status, 400)
  const verified = await Promise.all([0, 1].map(() => execute('auth/verify', { token: tokens[0] })))
  assert.deepEqual(verified.map(r => r.status).sort(), [200, 400])
  const forgot = () => execute('auth/forgot', { email: person.email })
  const reset = (i: number) => execute('auth/reset', { token: tokens[i], password: 'test-only-password-change' })
  status = 202; await forgot()
  status = 503; assert.deepEqual(await (await forgot()).json(), { ok: true })
  assert.equal((await reset(3)).status, 400)
  status = 0
  const underway = forgot()
  await pending
  assert.equal((await reset(2)).status, 200)
  release!()
  assert.deepEqual(await (await underway).json(), { ok: true })
  assert.equal((await reset(4)).status, 400)
  assert.equal((await reset(2)).status, 400)
})

test('page language takes priority; scoped API errors and account mail retain useful meaning without translating user input', async t => {
  const payloads:{text:string;html:string;subject:string}[]=[]
  t.mock.method(globalThis,'fetch',async (_:string,opts:RequestInit)=>{
    payloads.push(JSON.parse(String(opts.body)));return Response.json({id:'fixture'},{status:202})
  })
  const {db,execute}=await fixture(configured); t.after(()=>db.close())
  const en={'accept-language':'zh-CN',referer:origin+'/register'}, zh={'accept-language':'en',referer:origin+'/zh/register'}
  assert.equal(requestLanguage(new Request(origin+'/api/a',{headers:{referer:'https://other.invalid/zh/','accept-language':'en-US'}})),'en')
  assert.equal(requestLanguage(new Request(origin+'/api/a',{headers:{'accept-language':'zh;q=0,en;q=0.9'}})),'en')
  const bad=await execute('auth/forgot',{email:'bad'},en)
  assert.equal(bad.status,400);assert.equal((await bad.json()).error,'Enter a valid email address.')
  assert.equal((await (await execute('auth/forgot',{email:'bad'},zh)).json()).error,'请填写有效邮箱')
  const a=await execute('auth/register',person,en);assert.equal(a.status,200)
  const headers={...en,cookie:a.headers.getSetCookie().find(c=>c.includes('better-auth.session_token='))!.split(';')[0]}
  assert.equal((await a.json()).user.name,person.name)
  const state=await (await execute('state',undefined,headers)).json()
  const timeline=await (await execute('actions/my.timeline',{},headers)).json()
  assert.ok(timeline.items.length && !/\p{Script=Han}/u.test(timeline.items[0].body))
  assert.ok(!/\p{Script=Han}/u.test(JSON.stringify([state.data.timeline,state.data.notifications])))
  await execute('auth/forgot',{email:person.email},zh)
  assert.match(payloads[0].html,/<html lang="en">/)
  assert.match(payloads[0].text,/within 30 minutes/)
  assert.match(payloads[1].html,/<html lang="zh-CN">/)
  assert.match(payloads[1].text,/\/zh\/reset\?token=/)
  assert.doesNotMatch(payloads[0].subject+payloads[0].text,/\p{Script=Han}/u)
  const escaped=mailTemplate({brand:'A&B',brandZh:''},'en','verify',new URL('https://example.org/verify?a=1&b=2'))
  assert.match(escaped.html,/A&amp;B/);assert.match(escaped.html,/a=1&amp;b=2/)
  const ledgerResult={items:[{reason:'全额退款，收回本单剩余积分'}]}
  localizedResults('billing.creditLedger',ledgerResult,'en')
  assert.equal(ledgerResult.items[0].reason,'Full refund; remaining credits from this order reclaimed.')
  const deliveries={items:[{lastError:'通知渠道拒绝请求'},{lastError:'HTTP 500'}]}
  localizedResults('delivery.list',deliveries,'en')
  assert.equal(deliveries.items[0].lastError,'Notification channel rejected the request.')
  assert.equal(deliveries.items[1].lastError,'HTTP 500')
  assert.equal(systemText('That category name already exists','zh','fallback'),'该分类名称已存在')
  assert.equal(systemText('Avatar not found','zh','fallback'),'未找到头像')
})

// @module support
test('operator reply queues one private notification in the verified ticket owner language; never echoes ticket text',async t=>{
  const sent:{to:string;from:string;html:string;subject:string;text:string}[]=[]
  const EMAIL={send:async(message:unknown)=>{sent.push(message as (typeof sent)[number]);return {messageId:'local-only'}}}
  const env={...configured,ADMIN_EMAIL:person.email,EMAIL_PROVIDER:'cloudflare',EMAIL,RESEND_API_KEY:''}
  t.mock.method(globalThis,'fetch',async()=>{throw Error('No external transport allowed')})
  const {db,store,execute,register}=await fixture(env);t.after(()=>db.close())
  const owner=await register(person), customer=await register(other)
  for(const [index,acc] of [owner,customer].entries()){
    const token=new URL(sent[index].text.split('\n')[1]).searchParams.get('token')
    assert.equal((await execute('auth/verify',{token},acc.headers)).status,200)
  }
  const headers={...customer.headers,'x-tenon-language':'en'}
  const body='私密问题 private ticket body', response='private operator draft'
  const ticket=await execute('actions/ticket.open',{subject:'private subject',body},headers)
  assert.equal(ticket.status,200);const {id}=await ticket.json()
  assert.equal((await execute('actions/ticket.reply',{id,body},headers)).status,200)
  const h={...owner.headers,'x-tenon-language':'zh','idempotency-key':'ticket-reply-fixture-0000000000'}
  assert.equal((await execute('actions/ticket.respond',{id,body:response},h)).status,200)
  assert.equal((await execute('actions/ticket.respond',{id,body:response},h)).status,200)
  await flush(store,env);await flush(store,env)
  assert.equal(sent.length,3)
  const email=sent[2]
  assert.equal(email.to,other.email);assert.match(email.html,/<html lang="en">/)
  assert.match(email.text,/https:\/\/localhost\/support/);assert.match(email.text,/Sign in/)
  assert.ok(!JSON.stringify(email).includes(body) && !JSON.stringify(email).includes(response) && !JSON.stringify(email).includes('private subject'))
})
// @end

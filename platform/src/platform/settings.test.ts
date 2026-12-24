import { createHmac } from 'node:crypto'
import { snapshot } from './backup.ts'
import { sql } from 'drizzle-orm'
import { read as select, write } from './db/select.ts'
import type { RelationalDb } from './storage.ts'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { enabled } from '../product.ts'
import { createApi, isolated } from './api.ts'
import { newPassword } from './auth.ts'
import { sqliteStore } from './local.ts'
import { sha, type Settings } from './model.ts'
import { requestSettings } from './settings.ts'
import { publicPageData } from './seo.ts' // @only billing

const read = (db: RelationalDb) => select(db, async q => {
  await q.credentials()
  q.s.audit = await q.repo.list('auditLogs', sql``)
})
const origin = 'https://site.invalid'
const password = 'synthetic.' + crypto.randomUUID()
const hash = newPassword(password)
function setup() {
  return {
    BETTER_AUTH_SECRET: crypto.randomUUID()+crypto.randomUUID(), APP_URL: origin, ADMIN_EMAIL: 'owner@example.org',
    TENON_SETTINGS_ENABLED: 'true',
    TENON_SETTINGS_KEY: crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''),
  }
}
async function fixture() {
  const env = setup()
  const db = await sqliteStore(':memory:', 'production')
  const store = isolated(db, env)
  const users = ['owner', 'operator', 'member']
  const cookies: Record<string,string> = {}
  for (const name of users) {
    const res=await createApi(db,env)(new Request(origin+'/api/auth/register',{method:'POST',
      headers:{origin,'content-type':'application/json'},body:JSON.stringify({name,email:name+'@example.org',password})}))
    assert.equal(res.status,200,await res.clone().text())
    cookies[name]=res.headers.getSetCookie().find(c=>c.includes('better-auth.session_token='))!.split(';')[0]
    const {user}=await res.json()
    await db.atomic([{query:sql`UPDATE users SET verified=1,role=${name==='member'?'user':'admin'} WHERE id=${user.id}`,expected:1},
      {query:sql`UPDATE identity_users SET email_verified=1 WHERE id=${user.id}`,expected:1}])
  }
  function client(config: Settings = env) {
    const api = createApi(db, config)
    const send = (path: string, user = 'owner', input?: object, extra: Record<string, string> = {}) =>
      api(new Request(origin + '/api/' + path, {
        method: input ? 'POST' : 'GET',
        headers: { origin, cookie: cookies[user] || '', 'content-type': 'application/json',
          'idempotency-key': crypto.randomUUID(), ...extra },
        body: input ? JSON.stringify(input) : undefined,
      }))
    return { send, set: (payload: object, user?: string, headers?: Record<string, string>) =>
      send('admin/settings', user, { password, ...payload }, headers) }
  }
  return { env, store, db, client }
}

// @module billing
test('定价页与访客状态使用同一组数据库支付凭据，只公开能力', { skip: !enabled('billing') }, async t => {
  const { db, env, client } = await fixture()
  t.after(async () => db.close?.())
  const { set, send } = client()
  const fields = { STRIPE_SECRET_KEY: crypto.randomUUID(), STRIPE_WEBHOOK_SECRET: crypto.randomUUID() }
  for (const [id, value] of Object.entries(fields)) assert.equal((await set({ id, value })).status, 200)
  const state = await (await send('state', 'visitor')).json()
  const page = await publicPageData(new URL(origin + '/pricing'), db, env)
  assert(state.providers.payments.includes('stripe'))
  assert.deepEqual(page.state.providers, state.providers)
  const serialized = JSON.stringify([state, page])
  for (const value of [env.TENON_SETTINGS_KEY, ...Object.keys(fields), ...Object.values(fields)])
    assert(!serialized.includes(value))
  for (const { box, iv } of Object.values((await read(db)).credentials!))
    assert(!serialized.includes(box) && !serialized.includes(iv))
})
// @end

test('管理开关关闭不读取额外数据，只有密码所有者可写固定字段', async t => {
  const { env, store, db, client } = await fixture()
  t.after(async () => db.close?.())
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw Error('禁止外联') })
  const field = { id: 'RESEND_API_KEY', value: 'demo-value' }
  const off = { ...env, TENON_SETTINGS_ENABLED: 'false' }
  await requestSettings({ ...db, async unit() { throw Error('禁用时不应读库') } }, off)
  assert.equal((await client(off).set(field)).status, 403)
  assert.equal((await client({ ...env, TENON_SETTINGS_KEY: 'short' }).set(field)).status, 503)
  const { set, send } = client()
  for (const who of ['operator', 'member', 'visitor']) {
    assert.equal((await set(field, who)).status, 403)
    assert.equal((await (await send('state', who)).json()).admin?.settings, undefined)
  }
  assert.equal((await set(field, 'owner', { authorization: 'Bearer demo' })).status, 403)
  assert.equal((await set(field, 'owner', { origin: 'https://other.invalid' })).status, 403)
  assert.equal((await set({ ...field, password: 'not-the-owner' })).status, 401)
  for (const id of ['OPENAI_BASE_URL', 'ADMIN_EMAIL', 'DATABASE_URL', 'GOOGLE_REDIRECT_URI', '__proto__'])
    assert.equal((await set({ ...field, id })).status, 403)
  assert.equal((await set({ ...field, url: 'https://other.invalid' })).status, 400)
  assert.equal((await set({ ...field, value: 'header\r\nforged' })).status, 400)
  assert.equal(calls, 0)
  assert(!(await read(store)).credentials)
})

test('独立实例使用最新密钥，幂等写入和审计不泄露敏感值', async t => {
  const { env, db, store, client } = await fixture()
  t.after(async () => db.close?.())
  const writer = client()
  const reader = client({ ...env })
  const id = 'RESEND_API_KEY'
  const value = crypto.randomUUID()
  const key = crypto.randomUUID()
  const requestKey = { 'idempotency-key': key }
  const results = await Promise.all([1, 2].map(() => writer.set({ id, value }, 'owner', requestKey)))
  for (const response of results) assert.deepEqual(await response.json(), { ok: true })
  assert.equal((await writer.set({ id, remove: true }, 'owner', requestKey)).status, 409)
  const secret = (await read(store)).credentials![id]!
  assert.equal((await read(store)).audit.filter(v => v.operation === 'settings.save.' + id).length, 1)
  const state = await (await reader.send('state')).json()
  assert.equal(state.admin.settings.fields.find((v: { id: string }) => v.id === id).source, 'database')
  for (const word of [env.TENON_SETTINGS_KEY, password, value, key]) {
    assert(!JSON.stringify(state).includes(word))
    assert(!JSON.stringify(await snapshot(db)).includes(word))
  }
  assert(!JSON.stringify(state).includes(secret.box))
  assert(!JSON.stringify(state).includes(secret.iv))
  const next = crypto.randomUUID()
  assert.equal((await writer.set({ id, value: next })).status, 200)
  assert.notEqual((await read(store)).credentials![id]!.iv, secret.iv)
  assert.equal((await requestSettings(store, env))[id], next)
  const locked = client({ ...env, RESEND_API_KEY: value })
  assert.equal((await locked.set({ id, remove: true })).status, 403)
  assert.equal((await locked.set({ id, value: next })).status, 403)
  const auth: string[] = []
  t.mock.method(globalThis, 'fetch', async (address: string, init: RequestInit) => {
    assert.equal(address, 'https://api.resend.com/domains')
    assert.equal(init.redirect, 'error')
    auth.push(new Headers(init.headers).get('authorization')!)
    return new Response(null, { status: 200 })
  })
  // 为只读连接检查补齐发件人配置。所有网络调用都被模拟。
  const config = { ...env, EMAIL_FROM: 'test@example.org' }
  assert.equal((await (await client(config).send('state')).json()).accountMail, 'configured')
  assert.equal((await (await client({ ...config, RESEND_API_KEY: '' }).send('state')).json()).accountMail, 'unavailable')
  for (const candidate of [config, { ...config, RESEND_API_KEY: value }]) {
    const response = await client(candidate).send('actions/service.test', 'owner', { id: 'email' })
    assert.deepEqual(await response.json(), { ok: true })
  }
  assert.deepEqual(auth, ['Bearer ' + next, 'Bearer ' + value])
  assert.equal((await writer.set({ id, remove: true })).status, 200)
  assert.equal((await requestSettings(store, env))[id], undefined)
  assert.equal((await (await client(config).send('state')).json()).accountMail, 'unavailable')
})

test('主密钥不匹配、密文替换或自定义模型地址不能外发凭据', { skip: !enabled('ai') }, async t => {
  const { env, db, store, client } = await fixture()
  t.after(async () => db.close?.())
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw Error('禁止外联') })
  const id = 'OPENAI_API_KEY'
  const value = crypto.randomUUID()
  assert.equal((await client().set({ id, value })).status, 200)
  const custom = { ...env, OPENAI_BASE_URL: 'https://custom.invalid/api/' }
  assert.equal((await client(custom).set({ id, value })).status, 403)
  assert.equal((await requestSettings(store, custom))[id], undefined)
  assert.equal((await client(setup()).send('state')).status, 503)
  // 直接篡改存储的字段归属，保留原始密文和随机向量。
  await db.atomic([{ query: sql`UPDATE credentials SET id='GEMINI_API_KEY' WHERE id=${id}`, expected: 1 }])
  const broken = await client().send('actions/service.test', 'owner', { id: 'gemini' })
  assert.equal(broken.status, 503)
  assert(!(await broken.text()).includes(value))
  assert.equal(fetchMock.mock.callCount(), 0)
})

test('上线自查核对数据库地址，检查人民币支付、Replicate，标明数据库凭据未验证', {
  skip: !enabled('billing') || !enabled('ai'),
}, () => {
  const identityTestKey = crypto.randomUUID() + crypto.randomUUID()
  function doctor(patch: Record<string, string>) {
    const env = {
      SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, APP_URL: origin,
      BETTER_AUTH_SECRET: identityTestKey, ADMIN_EMAIL: 'owner@example.org', EMAIL_FROM: 'test@example.org', RESEND_API_KEY: password,
      DATABASE_URL: 'postgresql://db.invalid/site',
      CNY_PRICES: '{"spark":123}', ALIPAY_APP_ID: 'demo', ALIPAY_SELLER_ID: 'seller',
      ALIPAY_PRIVATE_KEY: password, ALIPAY_PUBLIC_KEY: password, REPLICATE_API_TOKEN: password,
      REPLICATE_IMAGE_VERSION: 'demo', IMAGE_PUT_URL: origin, IMAGE_WRITE_TOKEN: password,
      IMAGE_PUBLIC_URL: origin, ...patch,
    }
    const result = spawnSync(process.execPath, ['cli/tenonbox.mjs', 'doctor', '--production', '--json'], {
      env, encoding: 'utf8', windowsHide: true,
    })
    assert(!result.stdout.includes(password))
    return JSON.parse(result.stdout)
  }
  assert(doctor({}).ok)
  assert(doctor({ DATABASE_URL: 'libsql://db.invalid', TURSO_AUTH_TOKEN: password }).ok)
  assert(!doctor({ DATABASE_URL: 'libsql://db.invalid', TURSO_AUTH_TOKEN: '' }).ok)
  assert(!doctor({ DATABASE_URL: 'unknown://db.invalid/site' }).ok)
  assert(!doctor({ TENON_SETTINGS_ENABLED: 'true', TENON_SETTINGS_KEY: 'short' }).ok)
  const report = doctor({ ...setup(), REPLICATE_API_TOKEN: '' })
  assert(!report.ok)
  assert(JSON.stringify(report).includes('数据库中的凭据尚未验证'))
  assert(doctor({ ALIPAY_APP_ID: '', WECHAT_APP_ID: 'demo', WECHAT_MCH_ID: 'demo',
    WECHAT_PRIVATE_KEY: password, WECHAT_CERT_SERIAL: '123', WECHAT_PUBLIC_KEY_ID: 'demo',
    WECHAT_PUBLIC_KEY: password, WECHAT_API_V3_KEY: 'x'.repeat(32) }).ok)
})

test('owner draft probes use fixed read-only targets, never persist, and never send bot messages',async t=>{
  const {db,client,env}=await fixture()
  t.after(()=>db.close?.())
  const token=crypto.randomUUID()
  const calls:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(init.method,'GET');assert.equal(init.redirect,'error')
    calls.push(url)
    assert.equal(new Headers(init.headers).get('authorization'),'Bearer '+token)
    return new Response(null,{status:200})
  })
  const probe=(payload:Record<string,unknown>,who='owner')=>client().send('admin/settings/test',who,{password,...payload})
  assert.equal((await probe({id:'RESEND_API_KEY',value:token},'operator')).status,403)
  assert.equal((await probe({id:'RESEND_API_KEY',value:token,password:'not-the-password'})).status,401)
  assert.equal((await probe({id:'RESEND_API_KEY',value:token,url:'https://other.invalid'})).status,400)
  assert.equal((await client({...env,RESEND_API_KEY:token}).send('admin/settings/test','owner',{id:'RESEND_API_KEY',value:token,password})).status,403)
  assert.deepEqual(await (await probe({id:'RESEND_API_KEY',value:token})).json(),{ok:true})
  assert.deepEqual(await (await probe({id:'LARK_SIGNING_SECRET',value:token})).json(),{ok:true,evidence:'configuration'})
  const url='https://open.larksuite.com/open-apis/bot/v2/hook/example'
  assert.equal((await probe({id:'FEISHU_WEBHOOK_URL',value:url})).status,400)
  assert.equal((await probe({id:'LARK_WEBHOOK_URL',value:url+'?token=oops'})).status,400)
  assert.deepEqual(await (await probe({id:'LARK_WEBHOOK_URL',value:url})).json(),{ok:true,evidence:'configuration'})
  assert.deepEqual(calls,['https://api.resend.com/domains'])
  assert.equal((await requestSettings(db,env)).RESEND_API_KEY,undefined)
  assert(!(await read(db)).credentials)
  assert(!JSON.stringify(await read(db)).includes(token))
})

test('encrypted regional bots enqueue from fresh settings and sign only their own recipients',async t=>{
  const {db,client,env}=await fixture()
  t.after(()=>db.close?.())
  const {set,send}=client()
  const fields=async(lang:string)=>(await (await send('state','owner',undefined,{'x-tenon-language':lang})).json()).admin.settings.fields as {id:string;label:string}[]
  assert.equal((await fields('en')).find(f=>f.id==='RESEND_API_KEY')?.label,'API key')
  assert.equal((await fields('zh')).find(f=>f.id==='FEISHU_SIGNING_SECRET')?.label,'机器人签名密钥')
  const configs={LARK_WEBHOOK_URL:'https://open.larksuite.com/open-apis/bot/v2/hook/lark-fixture',
    FEISHU_WEBHOOK_URL:'https://open.feishu.cn/open-apis/bot/v2/hook/cn-fixture',
    LARK_SIGNING_SECRET:crypto.randomUUID(),FEISHU_SIGNING_SECRET:crypto.randomUUID(),LARK_LOCALE:'en',FEISHU_LOCALE:'zh'}
  for(const [id,value] of Object.entries(configs)) assert.equal((await set({id,value})).status,200,id)
  const op=await send('auth/register','visitor',{email:'new-'+crypto.randomUUID()+'@example.org',name:'new account',password})
  assert.equal(op.status,200,await op.clone().text())
  const {flush}=await import('./outbox.ts')
  const calls:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    const lark=url===configs.LARK_WEBHOOK_URL
    assert(lark || url===configs.FEISHU_WEBHOOK_URL)
    const body=JSON.parse(String(init.body))
    assert.equal(init.redirect,'error')
    assert.equal(body.sign,createHmac('sha256',body.timestamp+'\n'+(lark?configs.LARK_SIGNING_SECRET:configs.FEISHU_SIGNING_SECRET)).update('').digest('base64'))
    assert(body.content.post[lark?'en_us':'zh_cn'])
    calls.push(url)
    return Response.json({code:0})
  })
  await flush(db,env)
  assert.deepEqual(calls.sort(),[configs.LARK_WEBHOOK_URL,configs.FEISHU_WEBHOOK_URL].sort())
})

test('service checks distinguish read-only provider proofs from local config without delivering or writing',{skip:!enabled('ai') || !enabled('billing') || !enabled('support')},async t=>{
  const {testService}=await import('./admin.ts')
  const seen:string[]=[]
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    seen.push(url); assert.equal(init.method,'GET'); assert.equal(init.redirect,'error')
    return Response.json(url.includes('telegram.org') ? {ok:true}: {code:200})
  })
  const env={APP_URL:origin,REPLICATE_API_TOKEN:'example-token',KIE_API_KEY:'example-key',
    CREEM_PRODUCTS:'{"spark":"abc"}',CREEM_WEBHOOK_SECRET:'secret-value',CREEM_API_KEY:'example-creem',PAYMENT_TEST_MODE:'true',
    TELEGRAM_BOT_TOKEN:'1234:synthetic',TELEGRAM_CHAT_ID:'-456', LARK_WEBHOOK_URL:'https://open.larksuite.com/open-apis/bot/v2/hook/fixture'}
  for(const id of ['replicate','kie','creem','telegram']) assert.deepEqual(await testService(env,id),{ok:true})
  assert.deepEqual(seen,['https://api.replicate.com/v1/account','https://api.kie.ai/api/v1/chat/credit',
    'https://test-api.creem.io/v1/products/search?page_number=1&page_size=1','https://api.telegram.org/bot1234:synthetic/getMe'])
  assert.deepEqual(await testService(env,'lark'),{ok:true,evidence:'configuration'})
  await assert.rejects(testService({...env,LARK_WEBHOOK_URL:'https://invalid.test'},'lark'))
  let reads=0
  assert.deepEqual(await testService({...env,fileReadChecks:{tickets:async()=>{reads++}}},'files.tickets'),{ok:true})
  await assert.rejects(testService({...env,fileReadChecks:{tickets:async()=>{throw Error('redacted')}}},'files.tickets'),/连接失败/)
  assert.equal(reads,1);assert.equal(seen.length,4)
})

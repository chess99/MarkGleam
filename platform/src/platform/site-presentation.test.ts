import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'drizzle-orm'
import { fixture, identityTestConfig, origin, other } from './fixtures.ts'
import { publicPageData } from './seo.ts'
import { product } from '../product.ts'
import { createApi } from './api.ts'
import { access } from './db/repo.ts'
import type { SiteEditor } from '../contracts/site-presentation.ts'
const path = 'admin/site-presentation'

test('网站设置的角色、来源、版本、草稿和部署边界', async t => {
  const env = { ...identityTestConfig, TENON_SANDBOX: 'true', APP_URL: origin }
  const { db, register, execute } = await fixture(env)
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const get = (headers = {}) => execute(path, undefined, headers)
  const set = (values: object, revision: number, headers = owner.headers) => execute(path, { values, revision }, headers)
  for (const h of [{}, member.headers, owner.headers]) assert.equal((await get(h)).status, 403)
  const verify = (user: typeof owner) => execute('auth/verify', { token: new URL(user.previewUrl, origin).searchParams.get('token') }, user.headers)
  assert.equal((await verify(owner)).status, 200)
  assert.equal((await verify(member)).status, 200)
  const editor = await (await get(owner.headers)).json() as SiteEditor
  const { values } = editor
  assert.equal(editor.revision, 0)
  assert.deepEqual(values, { brand:product.brand, brandZh:product.brandZh, defaultTheme:'light', discoveryLocale:'en',
    palette:'vermilion',font:'humanist',textScale:'standard',navigation:'header',journalVisible:true,showcaseVisible:true,chatVisible:true,explorerVisible:true,
    ga4Id:'',plausibleDomain:'',plausibleOrigin:'https://plausible.io',clarityId:'',adsenseId:'',adsCmpId:'',crispId:'',tawkPath:'',
    noticeLive:false, noticeEn:'', noticeZh:'', listPageSize:10 })
  for (const h of [{}, member.headers, { ...owner.headers, authorization:'Bearer synthetic' }]) {
    assert.equal((await get(h)).status, 403)
    assert.equal((await execute(path, { values, revision:0 }, h)).status, 403)
  }
  assert.equal((await execute(path, { values, revision:0 }, { ...owner.headers, origin:'https://different.invalid' })).status, 403)
  for (const extra of [{ APP_URL:'https://different.invalid' }, { RESEND_API_KEY:'synthetic' }, { noticeLive:true },
    { palette:'custom-css' }, { navigation:'inject' }, { textScale:-2 }, { journalVisible:0 }, {ga4Id:'<script>'},
    {plausibleOrigin:'https://localhost'}, {plausibleOrigin:'https://account@example.org'}, {plausibleOrigin:'https://example.org/path'}, {plausibleDomain:'example.org\n'}, { crispId:'key' },
    {adsenseId:'ca-pub-bad'}, {adsCmpId:'-1'}, {tawkPath:'javascript:alert(1)'}, { defaultTheme:'auto' }, { discoveryLocale:'all' }, { listPageSize:0 }, { brand:' ' }, { noticeZh:'https://example.invalid' }]) {
    assert.equal((await set({ ...values, ...extra }, 0)).status, 400)
  }
  assert.equal((await set(values, 0)).status, 200)
  assert.equal((await (await get(owner.headers)).json()).revision, 0)
  const draft = { ...values, brand:'North House', brandZh:'北屋', noticeZh:'未公开的排期', noticeEn:'Unpublished timetable', listPageSize:20, discoveryLocale:'zh-CN', defaultTheme:'dark' }
  const writes = await Promise.all([set(draft, 0), set(draft, 0)])
  assert.deepEqual(writes.map(r=>r.status).sort(), [200,409])
  const newInstance = createApi(db, { ...env })
  const reread = await (await newInstance(new Request(origin + '/api/' + path, { headers:owner.headers }))).json()
  assert.deepEqual(reread.values, draft)
  const presented = await (await execute('state')).json()
  assert.equal(presented.site.brand, draft.brand)
  assert.equal(presented.admin, undefined)
  const admin = await (await execute('state', undefined, owner.headers)).json()
  assert.equal(admin.admin.listPageSize, 20)
  assert.equal(admin.admin.settings, undefined)
  const page = await publicPageData(new URL('https://different.invalid/zh/help'), db, env)
  assert.deepEqual(page.state.site, presented.site)
  assert.match(page.info.heading, /North House 北屋/)
  assert.equal(page.info.canonical, origin+'/zh/help')
  assert.equal(page.info.alternates.find(v => v.lang==='x-default')?.href, origin+'/zh/help')
  for (const publicValue of [page, presented, admin]) {
    const json = JSON.stringify(publicValue)
    for (const privateText of [draft.noticeZh, draft.noticeEn, 'noticeLive']) assert(!json.includes(privateText))
  }
  const audit = await access(db, repo => repo.list<{ roleChange: object }>('auditLogs', sql`WHERE operation='site.presentation.save'`))
  assert.equal(audit.length,1)
  assert(!JSON.stringify(audit).includes(draft.noticeEn))
  assert.equal((await set({ ...draft, noticeLive:true }, 1)).status, 200)
  const published = await publicPageData(new URL(origin+'/help'), db, env)
  assert.deepEqual(published.state.site.notice, { en:draft.noticeEn, zh:draft.noticeZh })
  assert.equal((await set(values, 2)).status, 200)
  assert.equal((await (await get(owner.headers)).json()).revision,3)
  const [row] = await access(db, repo=>repo.rows(sql`SELECT value_json FROM app_config WHERE key='site.presentation.v1'`))
  assert.deepEqual(JSON.parse(String(row.value_json)), { revision:3, overrides:{} })
  await db.atomic([{query:sql`UPDATE app_config SET value_json='{"revision":3,"overrides":{"noticeLive":true}}' WHERE key='site.presentation.v1'`,expected:1}])
  assert.equal((await get(owner.headers)).status, 503)
  const fallback = await publicPageData(new URL(origin+'/login'), db, env)
  assert.equal(fallback.state.site.brand, product.brand)
  assert.equal(fallback.state.site.notice, undefined)
})

test('site surfaces, public ads declaration and validated third parties update without rebuild', async t=>{
  const env={...identityTestConfig,TENON_SANDBOX:'true',APP_URL:origin}
  const {db,register,execute}=await fixture(env);t.after(()=>db.close())
  const owner=await register()
  await execute('auth/verify',{token:new URL(owner.previewUrl,origin).searchParams.get('token')},owner.headers)
  const api=createApi(db,env), get=(p:string)=>api(new Request(origin+p))
  const editor=await(await execute(path,undefined,owner.headers)).json() as SiteEditor
  assert.equal((await get('/ads.txt')).status,404)
  assert.equal((await(await execute('state')).json()).site.integrations,undefined)
  const values={...editor.values,journalVisible:false,showcaseVisible:false,chatVisible:false,explorerVisible:false,defaultTheme:'system',palette:'forest',font:'editorial',navigation:'side',textScale:'large',
    ga4Id:'G-SAMPLE123',plausibleDomain:'site.example.org',plausibleOrigin:'https://stats.example.org',adsenseId:'ca-pub-1234567890123456',adsCmpId:'123',clarityId:'test123',crispId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',tawkPath:'123456789012345678901234/default'}
  assert.equal((await execute(path,{revision:0,values},owner.headers)).status,200)
  assert.equal((await(await execute('state')).json()).site.integrations.plausibleOrigin,values.plausibleOrigin)
  assert.equal(await(await get('/ads.txt')).text(),'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n')
  assert.doesNotMatch(await(await get('/sitemap.xml')).text(),/\/(?:blog|showcase|cases)</)
  assert.doesNotMatch(await(await get('/llms.txt')).text(),/\/(?:blog|showcase|cases) \(/)
  for(const route of ['/zh/blog','/blog/new','/zh/showcase','/chat','/api-explorer','/cases']){
    const page=await publicPageData(new URL(origin+route),db,env)
    assert.equal(page.info.available,false);assert.equal(page.info.publicPage,false)
    assert.equal(page.info.article,undefined);assert.equal(page.showcase,undefined);assert.equal(page.posts,undefined);assert.deepEqual(page.info.alternates,[])
  }
  for(const p of ['/api/posts','/api/posts/new','/api/showcase']) assert.equal((await get(p)).status,404)
  assert.equal((await get('/api/state')).status,200)
  assert.equal((await execute(path,{revision:1,values:editor.values},owner.headers)).status,200)
  assert.equal((await get('/ads.txt')).status,404)
})

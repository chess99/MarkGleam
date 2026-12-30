import { sql } from 'drizzle-orm'
import { enabled, product } from '../product.ts'
import { unprefixed } from '../locale.ts'
import type { RelationalDb } from './storage.ts'
import { access, readOnly, type Repo } from './db/repo.ts'
import { day } from '../domain/model.ts'
import { check, cookie, cookieValue, secret } from './model.ts'

// Use a deliberately small, site-owned vocabulary. Unknown tags never become identifiers.
export const tagValues = {
  source: ['google','bing','github','newsletter','partner','social','community','wechat','direct'],
  medium: ['organic','email','social','cpc','paid','referral','affiliate','display'],
  campaign: ['launch','beta','newsletter','community','partner'],
  // Free-form URL arguments may contain personal data. Store only approved labels.
  term: ['brand','product','comparison','guide','ai','docs'],
  content: ['hero','footer','cta','banner','video','article','link','ad'],
}
const labels = ['unknown','direct','search','social','community','other']
const names = { ref:'tenon_invite', origin:'tenon_origin', prefs:'tenon_choices' } as const
const ttl = 30 * day, seconds = ttl / 1000
export type Origin = { source:string; medium:string; campaign:string; term:string; content:string; referrer:string; country:string }
export type Intake = { ref?:string; refUntil?:number; origin?:Origin; originUntil?:number }
export const refCode = (v:unknown) => typeof v === 'string' && /^(?:[0-9a-f]{16}|CH-[0-9a-f]{32})$/i.test(v) ? v.toUpperCase() : undefined
export function choices(req:Request) {
  const value = cookieValue(req,names.prefs)
  return { explicit: /^[01]{2}$/.test(value ?? ''), measure: (value === undefined || value === '' || value === '10' || value === '11') && req.headers.get('sec-gpc') !== '1',
    referral: value !== '00' && value !== '10' }
}

export async function saveChoices(req:Request, origin:string) {
  const browserOrigin=req.headers.get('origin')
  // A native form under Referrer-Policy: no-referrer may send Origin: null. Require browser-attested same-origin navigation then.
  const same=browserOrigin===origin || (browserOrigin==='null' && req.headers.get('sec-fetch-site')==='same-origin' && req.headers.get('sec-fetch-mode')==='navigate')
  check(req.method==='POST' && same && !req.headers.has('authorization'),'拒绝跨站请求',403)
  check(req.headers.get('content-type')?.split(';')[0] === 'application/x-www-form-urlencoded','无效表单',415)
  const raw = await req.text()
  check(raw.length < 128,'无效表单')
  const p = new URLSearchParams(raw)
  const [measure, referral, lang] = ['measure','referral','lang'].map(k => p.get(k))
  const privacy = product.externalApp?.privacy
  const location = lang === 'zh' ? privacy?.[0] ?? '/zh/privacy'
    : lang === 'en' ? privacy?.[1] ?? '/privacy' : lang === 'ja' ? privacy?.[2] : undefined
  check(location && [measure,referral].every(v => v === '1' || v === '0'),'无效表单')
  const metrics = measure === '1' && req.headers.get('sec-gpc') !== '1'
  const headers = new Headers({location,'cache-control':'no-store','referrer-policy':'no-referrer'})
  headers.append('set-cookie',cookie(req,names.prefs,(metrics ? '1':'0')+referral,365*day/1000))
  if (!metrics) headers.append('set-cookie',cookie(req,names.origin,'',0))
  if (referral === '0') headers.append('set-cookie',cookie(req,names.ref,'',0))
  return new Response(null,{status:303,headers})
}

function bucket(value:string | null, allowed:string[]) {
  const v=value?.toLowerCase()
  return !v ? 'unknown' : allowed.includes(v) ? v : 'other'
}
export function edgeCountry(req:Request) {
  // Nitro preserves the platform Request. Node and client-supplied Geo/IP headers are never trusted.
  const r=req as Request & {runtime?:{cloudflare?:{env?:unknown}};cf?:{country?:string}}
  const v=r.runtime?.cloudflare?.env && r.cf?.country
  return typeof v === 'string' && /^[A-Z]{2}$/.test(v) && v !== 'XX' ? v : 'unknown'
}
function referrer(req:Request, site:URL) {
  const raw=req.headers.get('referer')
  if (!raw) return 'direct'
  try {
    const url=new URL(raw)
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password) return 'other'
    if (url.origin===site.origin) return 'internal'
    const host=url.hostname.toLowerCase()
    const from=(...roots:string[])=>roots.some(v=>host===v || host.endsWith('.'+v))
    return from('google.com','bing.com','duckduckgo.com','baidu.com') ? 'search' :
      from('weixin.qq.com','twitter.com','x.com','linkedin.com') ? 'social' :
      from('github.com','reddit.com','ycombinator.com') ? 'community' : 'other'
  } catch { return 'other' }
}
export function validOrigin(value:unknown): value is Origin {
  if (!value || typeof value!=='object') return false
  const o=value as Origin
  return Object.keys(o).length === 7 && (Object.keys(tagValues) as (keyof typeof tagValues)[]).every(k =>
    ['unknown','other',...tagValues[k]].includes(o[k])) && labels.includes(o.referrer) &&
    typeof o.country==='string' && (o.country==='unknown' || /^[A-Z]{2}$/.test(o.country))
}

const encoder = new TextEncoder()
const keyName='acquisition:cookie-key:v1'
async function signingKey(db:RelationalDb, create:boolean) {
  const raw = await (create ? access : readOnly)(db, async repo => {
    const [row]=await repo.rows(sql`SELECT value_json FROM app_config WHERE key=${keyName}`)
    if(row) return JSON.parse(String(row.value_json)) as string
    if(!create) return null
    const value=secret()
    repo.writes.push({query:sql`INSERT INTO app_config(key,value_json,updated_at) VALUES(${keyName},${JSON.stringify(value)},${Date.now()})`,expected:1})
    return value
  },{global:true})
  return raw && crypto.subtle.importKey('raw',encoder.encode(raw),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
}
type Key=Awaited<ReturnType<typeof signingKey>>
function bytes(s:string) {return Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))}
function base(s:string){return btoa(s).replaceAll('=','').replaceAll('+','-').replaceAll('/','_')}
async function signed(key:CryptoKey, name:string, value:string | Origin, until:number) {
  const body=base(JSON.stringify([until,value]))
  const tag=await crypto.subtle.sign('HMAC',key,encoder.encode(name+'.'+body))
  return body+'.'+base(String.fromCharCode(...new Uint8Array(tag)))
}
async function unpack(key:Key, name:string, raw:string | undefined, now:number):Promise<{until:number; value:unknown} | undefined> {
  if (!key || !raw || raw.length>700 || !/^[\w-]+\.[\w-]{43}$/.test(raw)) return
  try {
    const [body,tag]=raw.split('.')
    if (!await crypto.subtle.verify('HMAC',key,bytes(tag),encoder.encode(name+'.'+body))) return
    const [until,value]=JSON.parse(new TextDecoder().decode(bytes(body)))
    if (Number.isSafeInteger(until) && now<until && until<=now+ttl) return {until,value}
  } catch { /* Treat malformed browser data as absent. */ }
}

export function eligibleReferral(code:string) {
  if (enabled('affiliate')) return code.startsWith('CH-') ?
    sql`SELECT c.user_id FROM affiliate_channels c JOIN users u ON u.id=c.user_id WHERE c.id=${code} AND c.status='active' AND u.disabled_at IS NULL` :
    sql`SELECT r.user_id FROM referrals r JOIN users u ON u.id=r.user_id WHERE r.code=${code} AND u.disabled_at IS NULL`
  return sql`SELECT id AS user_id FROM users WHERE 1=0`
}

export async function intake(db:RelationalDb, req:Request, explicit?:unknown, now=Date.now()):Promise<Intake> {
  const {measure,referral}=choices(req)
  const rc=enabled('affiliate') && referral ? cookieValue(req,names.ref) : undefined
  const oc=measure ? cookieValue(req,names.origin) : undefined
  const key=rc || oc ? await signingKey(db,false) : null
  const r=await unpack(key,names.ref,rc,now), o=await unpack(key,names.origin,oc,now)
  const fromCookie=refCode(r?.value)
  // Normalize only previously signed v1 cookies. Fresh input and archives still use strict checks.
  const attribution = o?.value && typeof o.value === 'object' && Object.keys(o.value).length === 5
    ? {term:'unknown',content:'unknown',...o.value} : o?.value
  const ref=enabled('affiliate') && referral ? fromCookie ?? refCode(explicit) : undefined
  return {ref,refUntil:fromCookie ? r!.until : undefined,
    origin:validOrigin(attribution) ? attribution : undefined, originUntil:o?.until}
}
export function clearIntake(req:Request,headers:Headers) {
  for (const name of [names.ref,names.origin]) if (cookieValue(req,name)) headers.append('set-cookie',cookie(req,name,'',0))
}

// Only actual HTML document requests participate. No API call, static asset, reset token or auth callback ever does.
export async function landing(req:Request, db:()=>Promise<RelationalDb>, now=Date.now()) {
  const url=new URL(req.url), route=unprefixed(url.pathname)
  if (req.method!=='GET' || url.pathname.startsWith('//') || route.startsWith('//') || /^(?:\/api(?:\/|$)|\/_|\/(?:reset-password|verify-email|forgot-password|settings|admin)(?:\/|$))/.test(route)) return
  const destination=req.headers.get('sec-fetch-dest')
  if ((destination && destination!=='document') || /prefetch|prerender/i.test([req.headers.get('purpose'),req.headers.get('sec-purpose')].join(' '))) return
  const tagged=[...url.searchParams.keys()].some(k=>k==='ref' || k.startsWith('utm_'))
  const options=choices(req)
  const headers=new Headers()
  const finish=()=>({headers,redirect:tagged ? new Response(null,{status:303,headers:new Headers(headers)}) : null})
  if (tagged) {headers.set('location',url.pathname);headers.set('referrer-policy','no-referrer');headers.set('cache-control','private, no-store')}
  if (cookieValue(req,'better-auth.session_token') || cookieValue(req,'__Secure-better-auth.session_token')) return finish()
  const ref=enabled('affiliate') && options.referral ? refCode(url.searchParams.get('ref')) : undefined
  const source=options.measure ? referrer(req,url) : 'internal'
  const measure=options.measure && route!=='/privacy' && ((source!=='internal' && source!=='direct') || [...url.searchParams.keys()].some(k=>k.startsWith('utm_'))) && !cookieValue(req,names.origin)
  if (!ref && !measure) return finish()
  const store=await db()
  const first=await intake(store,req,undefined,now)
  const fresh=ref && !first.ref && (await readOnly(store,r=>r.rows(eligibleReferral(ref)),{workspaces:[]})).length ? ref : undefined
  if (!fresh && !measure) return finish()
  const key=await signingKey(store,true)
  if (!key) throw Error('Unable to prepare first-party cookie')
  if(fresh) headers.append('set-cookie',cookie(req,names.ref,await signed(key,names.ref,fresh,now+ttl),seconds))
  if(measure) {
    const info:Origin={source:bucket(url.searchParams.get('utm_source'),tagValues.source),medium:bucket(url.searchParams.get('utm_medium'),tagValues.medium),
      campaign:bucket(url.searchParams.get('utm_campaign'),tagValues.campaign),
      term:bucket(url.searchParams.get('utm_term'),tagValues.term),content:bucket(url.searchParams.get('utm_content'),tagValues.content),referrer:source==='internal'?'unknown':source,country:edgeCountry(req)}
    headers.append('set-cookie',cookie(req,names.origin,await signed(key,names.origin,info,now+ttl),seconds))
  }
  return finish()
}

export async function originSummary(repo:Repo, from:number, until:number) {
  const dims = ['source','medium','campaign','term','content','referrer','country'] as const
  const bounds=sql`created_at >= ${from} AND created_at < ${until}`
  const [row]=await repo.rows(sql`SELECT COUNT(*) AS n FROM signup_origins WHERE ${bounds}`)
  const grouped:Record<string,{label:string;count:number}[]>={}
  for(const name of dims) {
    const col=sql.identifier(name)
    grouped[name]=(await repo.rows(sql`SELECT ${col} AS label,COUNT(*) AS n FROM signup_origins WHERE ${bounds}
      GROUP BY ${col} ORDER BY COUNT(*) DESC,${col} ASC LIMIT 10`)).map(r=>({label:String(r.label),count:Number(r.n)}))
  }
  return {measured:Number(row.n),groups:grouped}
}

// First-party aggregate only: fixed event vocabulary and 35 rolling date slots.
// Never store URL, IP, user/session ID, raw event body, referrer, or a unique visitor ID here.
const publicEvents = ['public_home','public_pricing','public_docs','public_blog','public_showcase']
export async function recordPublicEvent(db:RelationalDb, req:Request, origin:string, now=Date.now(), admit?:()=>Promise<void>) {
  const result=()=>new Response(null,{status:204,headers:{'cache-control':'no-store'}})
  check(req.method==='POST','请求方法不允许',405)
  check(req.headers.get('origin')===origin && !req.headers.has('authorization'),'拒绝跨站请求',403)
  if(!choices(req).measure) return result()
  check(req.headers.get('content-type')?.split(';')[0]==='application/json','无效 JSON',415)
  const reader=req.body?.getReader()
  check(reader,'缺少事件')
  let body='', size=0
  const decoder=new TextDecoder()
  try {
    for(;;) {
      const {done,value}=await reader.read()
      if(done) break
      size+=value.byteLength
      if(size>128){await reader.cancel();check(false,'事件内容过大',413)}
      body+=decoder.decode(value,{stream:true})
    }
    body+=decoder.decode()
  } finally { reader.releaseLock() }
  let input:unknown
  try{ input=JSON.parse(body) }catch{ check(false,'无效事件') }
  check(input && typeof input==='object' && Object.keys(input).length===1 &&
    'event' in input && typeof input.event==='string' && publicEvents.includes(input.event),'未知事件')
  await admit?.()
  const date=Math.floor(now/day)*day
  const key='acquisition:daily:'+input.event+':'+(date/day%35)
  await db.atomic([{query:sql`INSERT INTO app_config(key,value_json,updated_at) VALUES(${key},'1',${date})
    ON CONFLICT(key) DO UPDATE SET value_json=CASE WHEN app_config.updated_at < excluded.updated_at THEN '1'
      WHEN app_config.updated_at=excluded.updated_at AND CAST(app_config.value_json AS INTEGER)<1000000
      THEN CAST(CAST(app_config.value_json AS INTEGER)+1 AS TEXT) ELSE app_config.value_json END,
      updated_at=CASE WHEN app_config.updated_at < excluded.updated_at THEN excluded.updated_at ELSE app_config.updated_at END`,expected:1}])
  return result()
}

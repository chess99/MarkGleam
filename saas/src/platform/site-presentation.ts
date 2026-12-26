import { sql } from 'drizzle-orm'
import { integrationDefaults, styleDefaults, surfaceDefaults, type Integrations } from '../contracts/site-presentation.ts'
import { product } from '../product.ts'
import type { PublicSite, SiteEditor, SitePresentation } from '../contracts/site-presentation.ts'
import { access, readOnly, insert, type Repo } from './db/repo.ts'
import { Selection } from './db/select.ts'
import { sessionDigest, sessionUser } from './auth.ts'
import { check, object, type Input } from './model.ts'
import { HttpError, type RelationalDb } from './storage.ts'

const key = 'site.presentation.v1'
class InvalidPresentation extends HttpError {
  constructor() { super(503, '站点设置无法读取，请检查配置备份') }
}

function defaults(): SitePresentation {
  return {
    ...styleDefaults, ...surfaceDefaults, ...integrationDefaults, brand: product.brand, brandZh: product.brandZh, defaultTheme: 'light', discoveryLocale: 'en',
    noticeLive: false, noticeEn: '', noticeZh: '', listPageSize: 10,
  }
}

function plain(value: unknown, max: number) {
  check(typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069<>]/u.test(value)
    && !/(?:\/\/|(?:javascript|data|mailto):)/iu.test(value), '请使用纯文本，不要填写网址、标记或控制字符')
  return value.trim()
}

function validate(input: unknown): SitePresentation {
  check(object(input) && Object.keys(input).every(k => Object.hasOwn(defaults(), k)), '站点设置字段无效')
  const brand = plain(input.brand, 64), brandZh = plain(input.brandZh, 64)
  const noticeEn = plain(input.noticeEn, 180), noticeZh = plain(input.noticeZh, 180)
  const { defaultTheme, discoveryLocale, noticeLive, listPageSize } = input
  check(brand && (defaultTheme === 'light' || defaultTheme === 'dark' || defaultTheme === 'system') && (discoveryLocale === 'en' || discoveryLocale === 'zh-CN')
    && (listPageSize === 10 || listPageSize === 20 || listPageSize === 40)
    && typeof noticeLive === 'boolean', '请检查站点名称和选项')
  check(!noticeLive || (noticeEn && noticeZh), '发布公告前请填写中英文两个版本')
  const one = <T extends string>(value:unknown, choices:readonly T[]) => {
    check(choices.includes(value as T),'无效的外观选项'); return value as T
  }
  const surfaces = { ...surfaceDefaults }
  for (const k of Object.keys(surfaces) as (keyof typeof surfaces)[]) {
    check(typeof input[k]==='boolean','无效的功能可见性选项'); surfaces[k]=input[k] as boolean
  }
  const integrations = { ...integrationDefaults }
  const host=/^(?=.{3,253}$)(?!.*\.(?:local|internal|localhost|test|invalid)$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i
  for (const [key, pattern] of Object.entries({
    ga4Id:/^G-[A-Z0-9]{4,20}$/, plausibleDomain:host, clarityId:/^[a-z0-9]{4,30}$/i,
    adsCmpId:/^[1-9][0-9]{0,4}$/, adsenseId:/^ca-pub-[0-9]{16}$/, crispId:/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,
    tawkPath:/^[a-f0-9]{24}\/[a-z0-9]{4,32}$/i,
  })) {
    const v=input[key]; check(typeof v==='string' && (!v || pattern.test(v)) && !/[\r\n]/.test(v),'无效的公开集成标识')
    integrations[key as keyof Integrations]=v
  }
  const v=input.plausibleOrigin; let origin:URL|undefined
  if(typeof v==='string' && v.length<=280) try { origin=new URL(v) } catch {}
  check(origin && origin.protocol==='https:' && host.test(origin.hostname) && (v===origin.origin || v===origin.origin+'/'),'请输入不带凭据、路径或查询参数的公开 HTTPS 来源')
  integrations.plausibleOrigin=origin.origin
  return { brand, brandZh, defaultTheme, discoveryLocale, noticeLive, noticeEn, noticeZh, listPageSize, ...surfaces, ...integrations,
    palette:one(input.palette,['vermilion','cobalt','forest'] as const), font:one(input.font,['humanist','editorial','system'] as const),
    textScale:one(input.textScale,['compact','standard','large'] as const), navigation:one(input.navigation,['header','side'] as const) }
}

async function load(repo: Repo): Promise<{ editor: SiteEditor; raw?: string }> {
  const base = defaults()
  const [row] = await repo.rows(sql`SELECT value_json FROM app_config WHERE key=${key}`)
  if (!row) return { editor: { revision: 0, values: base, defaults: base } }
  try {
    const raw = String(row.value_json)
    const { revision, overrides } = JSON.parse(raw)
    if (!Number.isSafeInteger(revision) || revision < 1 || !object(overrides)) throw Error('invalid')
    return { editor: { revision, values: validate({ ...base, ...overrides }), defaults: base }, raw }
  } catch { throw new InvalidPresentation() }
}

// No draft, audit, environment or service credentials enter a public response. Do not spread a stored object.
export function publicPresentation(values: SitePresentation): PublicSite {
  const { brand, brandZh, defaultTheme, discoveryLocale } = values
  const {palette,font,textScale,navigation,journalVisible,showcaseVisible,chatVisible,explorerVisible,
    ga4Id,plausibleDomain,plausibleOrigin,clarityId,adsenseId,adsCmpId,crispId,tawkPath}=values
  return { brand, brandZh, defaultTheme, discoveryLocale, palette,font,textScale,navigation,journalVisible,showcaseVisible,chatVisible,explorerVisible,
    ...((ga4Id||plausibleDomain||clarityId||adsenseId||crispId||tawkPath) && {integrations:{ga4Id,plausibleDomain,plausibleOrigin,clarityId,adsenseId,adsCmpId,crispId,tawkPath}}),
    ...(values.noticeLive && { notice: { en: values.noticeEn, zh: values.noticeZh } }) }
}
export function readPresentation(db: RelationalDb) {
  return readOnly(db, async repo => {
    try { return (await load(repo)).editor.values }
    catch (err) {
      // Invalid display metadata must not expose unvalidated text or take down sign-in.
      // The editor still reports the corrupt record and refuses to overwrite it.
      if (err instanceof InvalidPresentation) return defaults()
      throw err
    }
  }, { workspaces: [] })
}

export async function siteEditor(db: RelationalDb, request: Request, input?: Input) {
  check(!request.headers.has('authorization'), '需要浏览器会话', 403)
  const digest = await sessionDigest(request)
  // Session, current role, prior revision and the audit record share one transactional window.
  return (input ? access : readOnly)(db, async repo => {
    const q = new Selection(repo, db)
    await q.identity({ session: digest })
    const user = sessionUser(q.s, digest)
    check(user?.role === 'admin' && user.verified, '需要已验证的站点管理员', 403)
    const { editor, raw } = await load(repo)
    if (!input) return editor
    check(Object.keys(input).length === 2 && Object.hasOwn(input, 'values') &&
      Number.isSafeInteger(input.revision) && Number(input.revision) >= 0, '请提交完整的站点设置和版本号')
    check(editor.revision === input.revision, '站点设置已被修改，请重新载入后再保存', 409)
    const values = validate(input.values)
    const keys = Object.keys(values) as (keyof SitePresentation)[]
    const changed = keys.filter(k => values[k] !== editor.values[k])
    if (!changed.length) return editor
    const revision = editor.revision + 1, now = Date.now()
    const overrides = Object.fromEntries(keys.filter(k => values[k] !== editor.defaults[k]).map(k => [k, values[k]]))
    const value = JSON.stringify({ revision, overrides })
    repo.writes.push({ query: raw === undefined
      ? insert('appConfig', { key, value_json: value, updated_at: now })
      : sql`UPDATE app_config SET value_json=${value}, updated_at=${now} WHERE key=${key} AND value_json=${raw}`,
      expected: 1 })
    repo.writes.push({ query: insert('auditLogs', { id: crypto.randomUUID(), operation: 'site.presentation.save',
      user_id: user.id, created_at: now, role_change_json: JSON.stringify({ revision, changed }) }), expected: 1 })
    return { ...editor, values, revision }
  }, { global: true })
}

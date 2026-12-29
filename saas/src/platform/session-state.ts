import { sql } from 'drizzle-orm'
import { enabled, product } from '../product.ts'
import { browserView } from './browser-view.ts'
import { read } from './db/select.ts'
import { checkOwner } from './identity/owner.ts'
import { publicAgent } from './actions.ts'
import { sessionDigest, sessionUser } from './auth.ts'
import { requestLanguage } from './request-locale.ts'
import { permissions } from './roles.ts'
import { check, sandbox, type Settings } from './model.ts'
import { isOwner, requestSettings, settingsEnabled, settingsSummary } from './settings.ts'
import { publicPresentation, readPresentation } from './site-presentation.ts'
import { channels } from './outbox.ts'
import { installLookup } from './identity/bridge.ts'
import type { SitePresentation } from '../contracts/site-presentation.ts'
import type { RelationalDb } from './storage.ts'

// 沙盒允许本地预览找回链接，禁止两个环境复用同一份账户和会话。
export function isolated(store: RelationalDb, env: Settings): RelationalDb {
  return { ...store, policy: sandbox(env) ? undefined : {
    channels: channels(env), adminEmail: env.ADMIN_EMAIL?.trim().toLowerCase(),
  } }
}

// Start 的服务端加载器与浏览器刷新共用授权和字段白名单。
export async function pageState(db: RelationalDb, env: Settings, req: Request, route: string, offset: number, presentation: SitePresentation) {
  const store = isolated(db, env)
  const url = new URL(req.url)
  if (sandbox(env)) check(['127.0.0.1','localhost','[::1]'].includes(url.hostname), '沙盒仅支持本机访问', 403)
  check(store.mode === (sandbox(env) ? 'sandbox' : 'production'), '数据库环境不匹配', 503)
  installLookup(store, env, req)
  if (req.headers.has('cookie')) await checkOwner(store)
  return browserState(store, env, req, route, offset, presentation)
}

export async function browserState(store: RelationalDb, deployment: Settings, req: Request, route: string | undefined, offset: number, current?: SitePresentation) {
  const url = new URL(req.url)
  const full = route === undefined
  const adminPage = route === '/admin' || !!route?.startsWith('/admin/')
  const section = adminPage ? route!.slice('/admin/'.length) : ''
  check(!req.headers.has('authorization'), '令牌请使用 workspace.read', 403)
  const session = await sessionDigest(req)
  let account: { hasPassword:boolean; providers:string[] } | undefined
  const s = await read(store, async q => {
    const profile = full || route === '/settings' || route === '/settings/profile' || route === '/settings/security'
    await q.identity({ session }, profile || adminPage)
    const user = sessionUser(q.s, session)
    account = undefined
    if (user && profile) {
      const rows = await q.repo.rows(sql`SELECT DISTINCT provider_id FROM identity_accounts WHERE user_id=${user.id} AND provider_id IN ('github','google') ORDER BY provider_id`)
      account = { hasPassword:!!q.s.passwords[user.id], providers:rows.map(r=>String(r.provider_id)) }
    }
    const admin = user?.role === 'admin' && (full || adminPage)
    if (settingsEnabled(deployment)) await q.credentials()
    await q.view(user?.id, admin, true,
      Number.isInteger(offset) && Math.abs(offset) <= 840 ? offset * 60000 : 0, route, section)
  }, { workspaces: [] })
  const user = sessionUser(s, session)
  const env = await requestSettings(store, deployment, s)
  const presentation = current ?? await readPresentation(store)
  const canManageSettings = url.protocol === 'https:' && settingsEnabled(deployment) && isOwner(s, deployment, user)
  const site = publicPresentation(presentation)
  return {
    site, ...(full && { product: { ...product, brand: site.brand, brandZh: site.brandZh } }),
    ...browserView(s, env, user, route, requestLanguage(req)),
    ...(account && {account}), permissions: permissions(s, user),
    ...(enabled('agents') && user?.role === 'admin' && { agents: s.agents.filter(v => v.userId === user.id).map(publicAgent) }),
    ...((full || adminPage) && user?.role === 'admin' && {
      admin: {
        ...(user.verified && (sandbox(env) || url.protocol === 'https:') && { listPageSize: presentation.listPageSize }),
        auth: { invitations:user.verified, resetPassword:user.verified && !!s.passwords[user.id] },
        canManageSettings,
        settings: canManageSettings && (full || section === 'settings')
          ? settingsSummary(s, deployment, user,requestLanguage(req),env) : undefined,
      }
    }),
  }
}

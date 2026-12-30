import { projectPages } from '../contracts/capabilities.ts'
import { surfaceVisible } from '../contracts/site-presentation.ts'
import { isChinese, localized, unprefixed } from '../locale.ts'
import { readOnly } from './db/repo.ts'
import { publicTitles } from './discovery.ts'
import { enabled, visible } from '../product.ts'
import { home } from '../site/content.ts'
import { search } from './db/search.ts'
import { article as findPost } from '../modules/content/search.ts'
import { showcase as searchShowcase } from '../modules/showcase/search.ts'
import { publicPresentation, readPresentation } from './site-presentation.ts'
import type { PublicSite } from '../contracts/site-presentation.ts'
import { read } from './db/select.ts'
import { requestSettings, settingsEnabled } from './settings.ts'
import type { ArticleData as Article, PostsPage } from '../modules/content/domain/model.ts'
import type { ShowcasePage } from '../modules/showcase/domain/model.ts'
import { browserView } from './browser-view.ts'
import { check, requestOrigin, sandbox, type Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'

export async function pageInfo(url: URL, store: RelationalDb, env: Settings, current?: PublicSite) {
  check(store.mode === (sandbox(env) ? 'sandbox' : 'production'), '数据库环境不匹配', 503)
  const site = current ?? publicPresentation(await readPresentation(store))
  const zh = isChinese(url.pathname)
  const path = unprefixed(url.pathname)
  const route = path.replace(/\/$/, '') || '/'
  const available = visible(route) && surfaceVisible(route, site)
  async function findArticle(): Promise<Article | undefined> {
    if (available && enabled('content') && route.startsWith('/blog/')) {
      let slug: string
      try { slug = decodeURIComponent(route.slice(6)) } catch { return }
      if (!slug || slug.length > 120) return
      return await readOnly(store, repo => findPost(repo, slug), { global: true }) as Article | undefined
    }
    return undefined
  }
  const article = await findArticle()
  const page = projectPages.get(route)
  const title = page?.title[zh ? 0 : 1] || article?.title || (route === '/' ? home.title[zh ? 0 : 1] : publicTitles.get(route)?.[zh ? 0 : 1])
  const publicPage = available && !!title
  const brand = [site.brand, zh ? site.brandZh : ''].filter(Boolean).join(' ')
  const accountPages: Record<string, [string,string]> = {
    '/settings':['账户概览','Account overview'], '/settings/profile':['个人资料','Profile'],
    '/settings/security':['登录与安全','Security'], '/settings/inbox':['通知','Inbox'],
    '/settings/payments':['订单记录','Payments'], '/settings/billing':['会员与账单','Billing'],
    '/settings/credits':['积分明细','Credit history'], '/settings/redeem':['兑换码','Redeem a code'],
    '/api-explorer':['API 控制台','API console'], '/studio':['作品库','Library'], '/chat':['对话','Chat'],
    '/settings/api-keys':['访问令牌','API keys'], '/settings/tickets':['支持工单','Support'],
    '/settings/affiliates':['邀请奖励','Referrals'], '/sign-in':['登录','Log in'], '/sign-up':['创建账户','Create account'],
    '/forgot-password':['找回密码','Forgot password'], '/reset-password':['设置新密码','Reset password'],
    '/verify-email':['验证邮箱','Verify email'],
  }
  const label = publicPage ? title : accountPages[route]?.[zh ? 0 : 1]
  const heading = label ? label + ' · ' + brand : brand
  const description = !available ? brand : page?.description[zh ? 0 : 1] || article?.body.slice(0, 150) || (route === '/' ? home.description[zh ? 0 : 1] : route === '/create' && enabled('ai')
    ? zh ? '在线制作海报、文案、音乐和视频，管理并下载创意作品。' : 'Make posters, write copy, and create music and videos.' : brand + (title ? ' ' + title : ''))
  const origin = requestOrigin(env, url)
  const canonicalPath = route
  const canonical = origin + localized(canonicalPath, zh)
  const alternates = publicPage ? [{lang:'en', href:origin + canonicalPath}, {lang:'zh-CN', href:origin + localized(canonicalPath, true)}, {lang:'x-default', href:origin + localized(canonicalPath, site.discoveryLocale === 'zh-CN')}] : []
  return { route, available, article, origin, heading, description, canonical, publicPage, alternates, zh }
}

export function jsonLd(info: Awaited<ReturnType<typeof pageInfo>>) {
  const { article, canonical, heading, description } = info
  return {
    '@context': 'https://schema.org',
    '@type': article ? 'Article' : 'WebPage',
    url: canonical, name: heading, description,
    ...(article && { headline: article.title, datePublished: new Date(article.createdAt).toISOString() }),
  }
}

export async function publicPageData(url: URL, store: RelationalDb, env: Settings) {
  check(store.mode === (sandbox(env) ? 'sandbox' : 'production'), '数据库环境不匹配', 503)
  const site = publicPresentation(await readPresentation(store))
  const info = await pageInfo(url, store, env, site)
  const records = await read(store, async q => {
    await q.publicView(info.available ? info.route : '/help')
    if (settingsEnabled(env)) await q.credentials()
  }, { workspaces: [] })
  const effectiveEnv = await requestSettings(store, env, records)
  const state = {
    site, permissions: [], ...(enabled('agents') && {agents: []}),
    ...browserView(records, effectiveEnv, null, info.route, info.zh ? 'zh' : 'en'),
  }
  return { info, state, ...await publicCollections(info, store) }
}

export async function publicCollections(info: Awaited<ReturnType<typeof pageInfo>>, store: RelationalDb) {
  let posts: PostsPage | undefined
  if (info.available && enabled('content') && info.route === '/blog') {
    posts = await readOnly(store, repo => search(repo, 'post.list', { limit: 10, offset: 0 }), { global: true }) as PostsPage
  }
  let showcase: ShowcasePage | undefined
  if (info.available && enabled('showcase') && info.route === '/showcase') {
    showcase = await readOnly(store, repo => searchShowcase(repo, { limit: 12, offset: 0 }), { global: true })
  }
  return { posts, showcase }
}

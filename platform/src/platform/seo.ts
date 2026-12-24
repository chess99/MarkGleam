import { surfaceVisible } from '../contracts/site-presentation.ts'
import { isChinese, localized, unprefixed } from '../locale.ts'
import { access } from './db/repo.ts'
import { enabled, landingCopy, product } from '../product.ts'
import { article as findPost, search } from './db/search.ts' // @only content
import { showcase as searchShowcase } from './db/search.ts' // @only showcase
import { publicPresentation, readPresentation } from './site-presentation.ts'
import type { PublicSite } from '../contracts/site-presentation.ts'
import { read, reconcile } from './db/select.ts'
import { policy as registrationPolicy, enabledOneTap } from './identity/control.ts'
import { accountMail } from './account-mail.ts'
import { requestSettings, settingsEnabled } from './settings.ts'
import { view, type DomainState } from '../domain/index.ts'
import { publicProviders, visible } from './features.ts'
import { check, context, requestOrigin, oauthNames, sandbox, type Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'

const titles = new Map([
  ['/welcome', '首页'], ['/changelog', '更新日志'], ['/privacy', '隐私政策'], ['/terms', '服务条款'],
  ['/help', '帮助中心'], ['/cases', '使用案例'],
  ['/', 'AI 创作台'], ['/pricing', '定价'], ['/showcase', '发现'], ['/blog', '博客'],
  ['/docs', '使用文档'],
])

type Post = Omit<DomainState['posts'][number], 'userId'>
type Summary = Omit<Post, 'body'> & { excerpt: string; cover?: string }
type PostsPage = { total: number; items: Summary[]; categories: string[] }
type ShowcaseItem = Pick<DomainState['submissions'][number], 'id' | 'title' | 'url' | 'body' | 'cover' | 'createdAt'>
type Article = Post & { related: Summary[] }

export async function pageInfo(url: URL, store: RelationalDb, env: Settings, current?: PublicSite) {
  check(store.mode === (sandbox(env) ? 'sandbox' : 'production'), '数据库环境不匹配', 503)
  const site = current ?? publicPresentation(await readPresentation(store))
  const zh = isChinese(url.pathname)
  const path = unprefixed(url.pathname)
  const home=surfaceVisible(product.home,site)?product.home:'/welcome'
  const route = path === '/' ? home : path.replace(/\/$/, '')
  const available=surfaceVisible(route,site)
  async function findArticle(): Promise<Article | undefined> {
    // @module content
    if (available && enabled('content') && route.startsWith('/blog/')) {
      let slug: string
      try { slug = decodeURIComponent(route.slice(6)) } catch { return }
      if (!slug || slug.length > 120) return
      return await access(store, repo => findPost(repo, slug), { global: true }) as Article | undefined
    }
    // @end
    return undefined
  }
  const article = await findArticle()
  const english = new Map([['/', 'AI Studio'], ['/welcome', 'Home'], ['/changelog', 'Changelog'], ['/privacy', 'Privacy'], ['/terms', 'Terms of service'], ['/help', 'Help center'], ['/cases', 'Use cases'], ['/pricing', 'Pricing'], ['/showcase', 'Explore'], ['/blog', 'Blog'], ['/docs', 'Documentation']])
  const title = article?.title || (route === '/welcome' ? landingCopy().title[zh ? 0 : 1] : (zh ? titles : english).get(route))
  const publicPage = available && !!title && (route !== '/pricing' || enabled('billing')) &&
    (!['/blog', '/cases'].includes(route) || enabled('content')) && (route !== '/showcase' || enabled('showcase'))
  const brand = [site.brand, zh ? site.brandZh : ''].filter(Boolean).join(' ')
  const heading = publicPage ? title + ' · ' + brand : brand
  const description = !available ? brand : article?.body.slice(0, 150) || (route === '/welcome' ? landingCopy().summary[zh ? 0 : 1] : route === '/' && enabled('ai')
    ? zh ? '在线制作海报、文案、音乐和视频，管理并下载创意作品。' : 'Make posters, write copy, and create music and videos.' : brand + (title ? ' ' + title : ''))
  const origin = requestOrigin(env, url)
  const canonicalPath = route === home ? '/' : route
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
  if ((info.route === '/pricing' || info.route === '/welcome') && enabled('billing')) await reconcile(store, true) // @only billing
  const records = await read(store, async q => {
    await q.publicView(info.available ? info.route : '/help')
    if (settingsEnabled(env)) await q.credentials()
  }, { workspaces: [] })
  const effectiveEnv = await requestSettings(store, env, records)
  const domain = visible(records.domain)
  const state = {
    site, user: null, permissions: [], agents: [], sandbox: sandbox(effectiveEnv), oauth: oauthNames(effectiveEnv), accountMail: accountMail(effectiveEnv).mode, registration:registrationPolicy(effectiveEnv), googleOneTapClient:enabledOneTap(effectiveEnv),
    providers: publicProviders(domain, effectiveEnv),
    data: view(domain, context(records, effectiveEnv, null)),
  }
  let posts: PostsPage | undefined
  // @module content
  if (info.available && enabled('content') && info.route === '/blog') {
    posts = await access(store, repo => search(repo, 'post.list', { limit: 10, offset: 0 }), { global: true }) as PostsPage
  }
  // @end
  let showcase: { total: number; items: ShowcaseItem[] } | undefined
  // @module showcase
  if (info.available && enabled('showcase') && info.route === '/showcase') {
    showcase = await access(store, repo => searchShowcase(repo, { limit: 12, offset: 0 }), { global: true })
  }
  // @end
  return { info, state, posts, showcase }
}

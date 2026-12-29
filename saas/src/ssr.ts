// Adapted for MarkGleam. See saas/NOTICE.
import { missingPage } from './site/missing.ts'
import { redirect } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { authSearch } from './auth-return.ts'
import { localized } from './locale.ts'
import type { loadPage } from './platform/page.ts'
import { runtime } from './platform/runtime.server.ts'
import { visible } from './ui/routes.ts'
import type { browserState } from './platform/session-state.ts'

type Input = { pathname: string; signal: AbortSignal }
type Page = Awaited<ReturnType<typeof loadPage>>
// 类型推导以实际返回的白名单投影为准，不在浏览器中导入驱动或服务端实现。
export type SessionState = Omit<Awaited<ReturnType<typeof browserState>>, 'product'>

const loadRoute = createIsomorphicFn()
  .server(async ({ pathname }: Input) => {
    const { loadPage } = await import('./platform/page.ts')
    const request = getRequest()
    const { store, settings } = await runtime(request)
    return loadPage(store, settings, request, pathname)
  })
  .client(async ({ pathname, signal }: Input): Promise<Page> => {
    const search = new URLSearchParams({ page: pathname })
    if (/^\/(?:zh\/)?admin(?:\/|$)/.test(pathname)) search.set('offset', String(new Date().getTimezoneOffset()))
    const res = await fetch('/api/session?' + search, { signal, cache: 'no-store' })
    if (!res.ok) throw Error('Unable to load page (' + res.status + ')')
    return res.json()
  })

type PageContext = {
  location: { publicHref: string }
  params: { locale?: string; _splat?: string }
  abortController: AbortController
}

export async function pageLoader({ location, params, abortController }: PageContext) {
  const url = new URL(location.publicHref, 'http://localhost')
  const { page, ...state } = await loadRoute({ pathname: url.pathname, signal: abortController.signal })
  const { info } = page
  const missing =
    (params.locale !== undefined && params.locale !== 'zh') ||
    !info.available ||
    !visible(info.route) ||
    (info.route.startsWith('/blog/') && !info.article)
  const session: SessionState = state
  return { ...page, state: session, missing }
}

export async function adminPageLoader(context: PageContext) {
  const page = await pageLoader(context)
  if (page.state.user?.role !== 'admin') page.missing = true
  return page
}

export async function requireAccount(context: PageContext) {
  const accountPage = await pageLoader(context)
  const { missing, state, info } = accountPage
  if (!missing && !state.user) {
    const search = new URL(context.location.publicHref, 'http://localhost').search
    throw redirect({
      to: localized('/sign-in', info.zh),
      search: authSearch(info.route, search),
      replace: true,
      headers: { 'cache-control': 'private, no-store' },
    })
  }
  if (!missing && (info.route === '/admin' || info.route.startsWith('/admin/'))) {
    const { adminNavigation } = await import('./ui/admin-navigation.ts')
    const {target} = adminNavigation(state, info.route, (zh,en) => info.zh ? zh : en)
    if (!target) accountPage.missing = true
    else info.heading = target[1] + ' · ' + info.heading
  }
  return { accountPage }
}

export type RouteData = Awaited<ReturnType<typeof pageLoader>>

export function routeHead(data?: RouteData) {
  if (!data) return {}
  const { info, schema } = data
  if (data.missing) return {
    meta: [
      { title: missingPage(localized(info.route, info.zh)).title + ' · ' + data.state.site.brand },
      { name: 'robots', content: 'noindex,follow' },
    ],
  }
  return {
    meta: [
      { title: info.heading },
      { name: 'description', content: info.description },
      { name: 'robots', content: info.publicPage ? 'index,follow' : 'noindex,nofollow' },
      { property: 'og:title', content: info.heading },
      { property: 'og:description', content: info.description },
      { property: 'og:type', content: info.article ? 'article' : 'website' },
      { property: 'og:image', content: info.origin + '/og.jpg' },
      { property: 'og:url', content: info.canonical },
      { name: 'twitter:card', content: 'summary_large_image' },
      { 'script:ld+json': schema },
    ],
    links: [
      { rel: 'canonical', href: info.canonical },
      ...info.alternates.map(({ lang, href }) => ({ rel: 'alternate', hrefLang: lang, href })),
    ],
  }
}

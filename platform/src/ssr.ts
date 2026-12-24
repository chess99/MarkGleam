import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { interactivePath } from './ui/routes.ts'
import { jsonLd, publicPageData } from './platform/seo.ts'
import { choices } from './platform/acquisition.ts'
import { runtime } from './platform/runtime.server.ts'

export const loadRouteData = createServerFn({ method: 'GET' })
  .validator((path: string) => {
    if (typeof path !== 'string' || path.length > 4096 || !path.startsWith('/')) throw new Error('无效页面路径')
    return path
  })
  .handler(async ({ data }) => {
    const request = getRequest()
    const { store, settings } = await runtime(request)
    const url = new URL(request.url)
    url.pathname = data
    const page = await publicPageData(url, store, settings)
    return { ...page, schema: jsonLd(page.info), choices: page.info.route === '/privacy' ? choices(request) : undefined }
  })

export async function pageLoader({ location }: { location: { publicHref: string } }) {
  const data = await loadRouteData({ data: new URL(location.publicHref, 'http://localhost').pathname })
  return { ...data, missing: !data.info.available || !data.info.publicPage && !interactivePath(data.info.route) }
}

export type RouteData = Awaited<ReturnType<typeof pageLoader>>

export function routeHead(data?: RouteData) {
  if (!data) return {}
  const { info, schema } = data
  return {
    meta: [
      { title: info.heading },
      { name: 'description', content: info.description },
      { name: 'robots', content: info.publicPage ? 'index,follow' : 'noindex,nofollow' },
      { property: 'og:title', content: info.heading },
      { property: 'og:description', content: info.description },
      { property: 'og:type', content: info.article ? 'article' : 'website' },
      { property: 'og:image', content: info.origin + '/social.svg' },
      { property: 'og:url', content: info.canonical },
      { name: 'twitter:card', content: 'summary_large_image' },
      { 'script:ld+json': schema },
    ],
    links: [{ rel: 'canonical', href: info.canonical }, ...info.alternates.map(({ lang, href }) => ({ rel: 'alternate', hrefLang: lang, href }))],
  }
}

// 此入口随构建产物放在 Nitro 的 index.mjs 旁，复用原始 fetch、scheduled 和 D1 绑定。
import platform from './index.mjs'
export { $DurableObject } from './index.mjs'

const aliases = new Map([
  ['/zh', '/'],
  ['/zh/pricing', '/pricing/'],
  ['/zh/privacy', '/privacy/'],
  ['/zh/terms', '/terms/'],
  ['/docs', '/en/'],
  ['/zh/docs', '/'],
  ['/welcome', '/en/'],
  ['/zh/welcome', '/'],
  ['/help', '/support'],
  ['/zh/help', '/zh/support'],
  ['/changelog', '/en/'],
  ['/zh/changelog', '/'],
])

async function pricing(request, env, ctx) {
  const response = await env.ASSETS.fetch(request)
  if (response.status !== 200 || request.method !== 'GET') return response
  // 搜索引擎和禁用脚本的访客也使用当前商品目录。请求不附带访客会话。
  const api = new Request(new URL('/api/access', request.url))
  const state = await platform
    .fetch(api, env, ctx)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
  const amount = state?.plan?.price
  const language = new URL(request.url).pathname.split('/')[1]
  const label =
    language === 'en' ? 'PRO Lifetime' : language === 'ja' ? 'PRO 買い切り版' : 'PRO 永久版'
  const html = (await response.text())
    .replace(
      /<pre><code>[^<]*<\/code><\/pre>/,
      '<pre><code>' + label + (amount ? ' · USD $' + amount / 100 : '') + '</code></pre>',
    )
    .replace(/(<script type="application\/ld\+json">)(.*?)(<\/script>)/s, (_, open, raw, close) => {
      const data = JSON.parse(raw)
      for (const item of data['@graph'])
        if (item['@type'] === 'WebApplication') {
          if (amount) item.offers[0].price = String(amount / 100)
          else delete item.offers
        }
      return open + JSON.stringify(data).replaceAll('<', '\\u003c') + close
    })
  const headers = new Headers(response.headers)
  for (const key of ['etag', 'last-modified', 'content-length', 'content-encoding'])
    headers.delete(key)
  headers.set('cache-control', 'no-store')
  return new Response(html, { headers })
}

export default {
  ...platform,
  fetch(request, env, ctx) {
    const url = new URL(request.url)
    const path = url.pathname.replace(/\/$/, '')
    if (aliases.has(path)) {
      url.pathname = aliases.get(path)
      return Response.redirect(url, 302)
    }
    if (/^\/(?:en\/|ja\/)?pricing$/.test(path)) return pricing(request, env, ctx)
    return platform.fetch(request, env, ctx)
  },
}

// MarkGleam 的编辑器由 Vite 独立构建。只在需要签发邀请 Cookie 或读取实时价格时访问平台。
import type { AccessSnapshot } from '../modules/billing/contracts/access.ts'
import { product } from '../product.ts'
import { landing } from './acquisition.ts'
import { runtime } from './runtime.server.ts'

type AssetRequest = Request & {
  runtime?: { cloudflare?: { env?: { ASSETS?: { fetch(req: Request): Promise<Response> } } } }
}

export async function editorPage(request: AssetRequest) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return
  const assets = request.runtime?.cloudflare?.env?.ASSETS
  if (!assets) return
  const url = new URL(request.url)
  const app = product.externalApp!
  const path = url.pathname.replace(/\/?$/, '/')
  const locale = app.pricing.indexOf(path)
  if (locale < 0 && !app.home.includes(path)) return
  const tagged = [...url.searchParams.keys()].some((k) => k === 'ref' || k.startsWith('utm_'))
  if (tagged && !url.searchParams.has('checkout')) {
    const touch = await landing(request, async () => (await runtime(request)).store)
    if (touch?.redirect) return touch.redirect
  }
  if (locale < 0 || request.method === 'HEAD') return assets.fetch(request)
  const headers = new Headers(request.headers)
  // 动态报价不使用静态文件的 304 或部分响应。
  for (const key of ['if-none-match', 'if-modified-since', 'range', 'if-range']) headers.delete(key)
  // 目录读取和静态文件下载可以并行。匿名目录请求不转发用户 Cookie。
  const [response, quote] = await Promise.all([
    assets.fetch(new Request(request, { headers })),
    runtime(request)
      .then(async ({ handle }) => {
        const r = await handle(new Request(new URL('/api/access', url)))
        if (!r.ok) throw Error('Catalog unavailable')
        const { plan, salesPaused } = (await r.json()) as AccessSnapshot
        return plan ? { price: plan.price, salesPaused } : null
      })
      .catch(() => null),
  ])
  if (response.status !== 200) return response
  // 同步更新可见金额、React 首次渲染读取的分值和结构化数据。下架或读取失败时不保留旧价。
  const discounted = quote && quote.price < (product.lifetime?.regular ?? 0)
  const html = (await response.text())
    .replace(/<p data-sales-paused="" hidden="">([^<]*)<\/p><span>/, (original, message) =>
      quote?.salesPaused ? '<p data-sales-paused="">' + message + '</p><span hidden="">' : original,
    )
    .replace(/<details id="static-steps">[\s\S]*?<\/details>/, section =>
      quote && !quote.salesPaused ? section : '',
    )
    .replace(/<(small|del) data-discount="">[^<]*<\/\1>/g, tag => discounted ? tag : '')
    .replace(/<strong data-current-price="\d+">[^<]*<\/strong><span>USD<\/span>/, () =>
      quote
        ? '<strong data-current-price="' + quote.price + '">$' +
          (quote.price / 100).toFixed(quote.price % 100 === 0 ? 0 : 2) +
          '</strong><span>USD</span>'
        : '<strong>—</strong>',
    )
    .replace(/(<script type="application\/ld\+json">)(.*?)(<\/script>)/s, (_, open, raw, close) => {
      const schema = JSON.parse(raw)
      for (const item of schema['@graph'])
        if (item['@type'] === 'WebApplication') {
          if (quote) {
            item.offers[0].price = String(quote.price / 100)
            if (quote.salesPaused) item.offers[0].availability = 'https://schema.org/OutOfStock'
          } else delete item.offers
        }
      return open + JSON.stringify(schema).replaceAll('<', '\\u003c') + close
    })
  const out = new Headers(response.headers)
  for (const key of ['etag', 'last-modified', 'content-length', 'content-encoding']) out.delete(key)
  out.set('cache-control', 'no-store')
  return new Response(html, { headers: out })
}

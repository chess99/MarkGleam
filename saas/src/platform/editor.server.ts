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
  const response = await assets.fetch(new Request(request, { headers }))
  if (response.status !== 200) return response
  const quote = await runtime(request)
    .then(async ({ handle }) => {
      const r = await handle(new Request(new URL('/api/access', url)))
      if (!r.ok) throw Error('Catalog unavailable')
      const { plan, salesPaused } = (await r.json()) as AccessSnapshot
      return plan ? { price: plan.price, salesPaused } : null
    })
    .catch(() => null)
  // 暂停新购时仍需展示目录报价。商品下架或读取失败时不使用构建时的旧价格。
  const html = (await response.text())
    .replace(/<p data-sales-paused hidden>([^<]*)<\/p>/, (_, message) =>
      quote?.salesPaused ? '<p data-sales-paused>' + message + '</p>' : '',
    )
    .replace(/<section aria-labelledby="static-steps">[\s\S]*?<\/section>/, section =>
      quote && !quote.salesPaused ? section : '',
    )
    .replace(/<span data-current-price>[^<]*<\/span>/, () =>
      quote
        ? '<span data-current-price> · USD $' +
          (quote.price / 100).toFixed(quote.price % 100 === 0 ? 0 : 2) +
          '</span>'
        : '',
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

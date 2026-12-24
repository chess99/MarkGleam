import { expect, test } from '@playwright/test'

// Override all three to check another anonymous, indexable bilingual page.
const path = process.env.TENON_PUBLIC_PATH ?? '/terms'
const en = process.env.TENON_PUBLIC_H1_EN ?? (path === '/terms' ? 'Terms of service' : '')
const zh = process.env.TENON_PUBLIC_H1_ZH ?? (path === '/terms' ? '服务约定' : '')
if (!/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(path) || !en.trim() || !zh.trim()) {
  throw Error('Set TENON_PUBLIC_PATH to a local page path and supply both TENON_PUBLIC_H1_EN and TENON_PUBLIC_H1_ZH')
}

test.use({ javaScriptEnabled: false, viewport: { width: 375, height: 810 } })
test('公开页在无脚本状态下可读，两种语言分别被发现', async ({ page, baseURL }) => {
  if (!baseURL || new URL(baseURL).hostname !== '127.0.0.1') throw Error('Local sandbox only')
  const config = await page.request.get('/api/state')
  expect(config.ok()).toBeTruthy()
  expect((await config.json()).sandbox).toBe(true)
  const sitemap = await page.request.get('/sitemap.xml')
  expect(sitemap.ok()).toBeTruthy()
  const xml = await sitemap.text()
  const guide = await page.request.get('/llms.txt')
  expect(guide.ok()).toBeTruthy()
  const links = await guide.text()
  for (const [locale, suffix, heading] of [['en', path, en], ['zh-CN', '/zh' + path, zh]]) {
    const url = baseURL + suffix
    const result = await page.goto(url, { waitUntil: 'domcontentloaded' })
    expect(result?.status()).toBe(200)
    await expect(page.locator('html')).toHaveAttribute('lang', locale)
    await expect(page.getByRole('heading', { name: heading, level: 1, exact: true })).toBeVisible()
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'index,follow')
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', url)
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute('href', baseURL + path)
    await expect(page.locator('link[rel="alternate"][hreflang="zh-CN"]')).toHaveAttribute('href', baseURL + '/zh' + path)
    const defaultHref = await page.locator('link[rel="alternate"][hreflang="x-default"]').getAttribute('href')
    expect([baseURL + path, baseURL + '/zh' + path]).toContain(defaultHref)
    expect(xml.split('<loc>' + url + '</loc>')).toHaveLength(2)
    expect(links).toContain('](' + url + ')')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  }
})

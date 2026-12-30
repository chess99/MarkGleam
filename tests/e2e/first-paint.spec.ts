import { test, expect, type Page } from '@playwright/test'
import product from '../../saas/src/product.json' with { type: 'json' }

const scripts = /\/editor-assets\/[^/]+\.js$/
async function beforeScripts(page: Page, path: string, inspect: () => Promise<void>) {
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(scripts, async (route) => {
    await hold
    await route.continue()
  })
  try {
    await page.goto(path, { waitUntil: 'commit' })
    await expect(page.locator('h1')).toBeVisible()
    await inspect()
  } finally {
    release()
  }
  await page.waitForLoadState('load')
  await page.unroute(scripts)
}

test('定价首屏直接展示正式卡片，账号核验不替换页面或清空报价', async ({ page }) => {
  const errors: string[] = []
  const files: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (req) => files.push(new URL(req.url()).pathname))
  await page.addInitScript(() => localStorage.setItem('markgleam-appearance', 'dark'))
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/access', async (route) => {
    await hold
    await route.continue()
  })
  const price = page.locator('.is-pro .pricing-price')
  const card = page.locator('.is-pro')
  let top: number | undefined
  let original: Awaited<ReturnType<typeof card.elementHandle>> | undefined
  try {
    await beforeScripts(page, '/en/pricing/?returnTo=%2Fen%2Fcode-to-image%2F', async () => {
      await expect(page.locator('.pricing-card')).toHaveCount(2)
      await expect(price).toContainText('$' + product.lifetime.price / 100)
      await expect(page.locator('.appearance-toggle .lucide-sun')).toBeVisible()
      await expect(page.locator('.appearance-toggle')).toBeDisabled()
      await expect(page.locator('.tool-guide')).toHaveCount(0)
      top = (await card.boundingBox())?.y
      original = await card.elementHandle()
    })
    await expect(page.locator('.appearance-toggle')).toBeEnabled()
    await expect(page.locator('.account-trigger')).toBeDisabled()
    await expect(price).toContainText('$' + product.lifetime.price / 100)
    await expect(page.locator('.payment-actions button')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Back to editor' })).toHaveAttribute(
      'href',
      '/en/code-to-image/',
    )
  } finally {
    release()
  }
  await expect(page.getByRole('button', { name: 'Sign in to purchase' })).toBeEnabled()
  expect(await original?.evaluate((node) => node.isConnected)).toBe(true)
  expect((await card.boundingBox())?.y).toBe(top)
  expect(
    files.filter((file) =>
      /\/editor-assets\/(editor-|DesktopMarkdownEditor-|katex-|rehype-)/.test(file),
    ),
  ).toEqual([])
  expect(errors).toEqual([])
})

test('窄屏隐私设置在读取期间保留正文位置和阅读进度', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const article = page.locator('.policy-page article')
  const body = article.locator('section:not(.privacy-preferences)').first()
  let top: number | undefined
  await beforeScripts(page, '/ja/privacy/', async () => {
    await expect(page.locator('.privacy-preferences form')).toHaveAttribute('aria-busy', 'true')
    await page.locator('.policy-page').evaluate((node) => {
      node.scrollTop = 125
    })
    top = (await body.boundingBox())?.y
  })
  await expect(page.getByRole('button', { name: '設定を保存' })).toBeEnabled()
  expect((await body.boundingBox())?.y).toBe(top)
  expect(await page.locator('.policy-page').evaluate((node) => node.scrollTop)).toBe(125)
})

for (const width of [1280, 375]) {
  test(`工具首帧对齐工作区，代码页跳过默认文稿的公式和 Markdown 高亮依赖 · ${width}px`, async ({
    page,
  }) => {
    const files: string[] = []
    page.on('request', (req) => files.push(new URL(req.url()).pathname))
    await page.setViewportSize({ width, height: 820 })
    let bounds
    await beforeScripts(page, '/en/code-to-image/', async () => {
      await expect(page.locator('.tool-guide')).toBeHidden()
      await expect(page.locator('.workspace')).toHaveAttribute('aria-busy', 'true')
      bounds = await page.locator('.preview-pane').boundingBox()
    })
    await expect(page.locator('pre[data-render-state=ready] code.hljs')).toBeVisible()
    expect(await page.locator('.preview-pane').boundingBox()).toEqual(bounds)
    expect(files.filter((file) => /\/(katex-|rehype-)/.test(file))).toEqual([])
    if (width === 375)
      expect(files.some((file) => file.includes('DesktopMarkdownEditor'))).toBe(false)
  })
}

test('脚本禁用时手机可滚动阅读工具说明和定价，入口下载失败可以重试', async ({
  browser,
  baseURL,
  page,
}) => {
  const reader = await browser.newPage({
    baseURL,
    javaScriptEnabled: false,
    viewport: { width: 320, height: 640 },
  })
  try {
    await reader.goto('/markdown-to-pdf/')
    await expect(reader.locator('.workspace')).toBeHidden()
    await expect(reader.locator('.tool-guide pre')).toBeVisible()
    await reader.locator('.tool-guide a[href="/en/markdown-to-pdf/"]').scrollIntoViewIfNeeded()
    await expect(reader.locator('.tool-guide a[href="/en/markdown-to-pdf/"]')).toBeInViewport()
    expect(
      await reader.locator('#root').evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBe(0)
    await reader.goto('/en/pricing/')
    await expect(reader.locator('.pricing-card')).toHaveCount(2)
    await expect(reader.locator('.is-pro .pricing-price')).toContainText('USD')
    await expect(reader.locator('.payment-actions span')).toBeHidden()
    await expect(reader.locator('.fallback-languages a')).toHaveCount(2)
  } finally {
    await reader.close()
  }
  await page.route(scripts, (route) => route.abort())
  await page.goto('/en/code-to-image/')
  await expect(page.locator('.load-retry')).toBeVisible()
  await expect(page.locator('.tool-guide')).toBeVisible()
  await page.unroute(scripts)
  await page.locator('.load-retry').click()
  await expect(page.getByTestId('export-surface')).toBeVisible()
})

test('首页按语言跳转时只启动一次账号检查和访问统计，保留查询参数与片段', async ({ page }) => {
  const paths: string[] = []
  page.on('request', (req) => paths.push(new URL(req.url()).pathname))
  await page.addInitScript(() => localStorage.setItem('markgleam-locale', 'ja'))
  await page.goto('/?source=test#editor')
  await expect(page).toHaveURL(/\/ja\/\?source=test#editor$/)
  await expect(page.locator('.account-trigger')).toBeEnabled()
  expect(paths.filter((path) => path === '/api/access')).toHaveLength(1)
  expect(paths.filter((path) => path === '/api/events')).toHaveLength(1)
})

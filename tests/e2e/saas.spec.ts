import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import product from '../../saas/src/product.json' with { type: 'json' }

test('站点署名只在页面中显示，不进入作品', async ({ page }) => {
  const link = page.getByRole('link', { name: 'Powered by TenonBox', exact: true })
  for (const path of ['/', '/en/pricing/', '/ja/pricing/', '/privacy/']) {
    await page.goto(path)
    await expect(page.getByRole('main')).toBeVisible()
    if (path === '/') {
      await expect(page.getByTestId('export-surface')).toBeVisible()
      await expect(page.getByTestId('export-surface')).not.toContainText('TenonBox')
    }
    if ('showPoweredBy' in product && product.showPoweredBy) {
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', 'https://github.com/chess99/TenonBox')
      await expect(link).toHaveAttribute('target', '_blank')
    } else {
      await expect(link).toHaveCount(0)
    }
  }
})

test('邮箱验证、沙盒买断、账户账单与编辑器跨页共享会话', async ({
  page,
  request,
  baseURL,
  context,
  browserName,
}) => {
  // WebKit 上整条流程还要完成跨设备预设恢复、WebP 导出和双标签页退出。
  if (browserName === 'webkit') test.setTimeout(70_000)
  const issued = await request.post('/api/auth/register', {
    headers: { origin: baseURL! },
    data: { email: randomUUID() + '@example.invalid', name: 'Operator', password: randomUUID() },
  })
  expect(issued.status()).toBe(200)
  const before = await page.request.get('/api/access')
  const guest = await before.json()
  expect(guest.sandbox).toBe(true)
  expect(guest.user).toBeNull()
  expect(guest.entitlement).toBe('free')
  const name = 'writer-' + randomUUID().slice(0, 8)
  const email = name + '@example.invalid'
  const pages: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'document') pages.push(new URL(request.url()).pathname)
  })
  await page.goto('/en/pricing/?checkout=forged')
  await page.getByRole('button', { name: 'Sign in to purchase' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Email address').fill(email)
  await dialog.getByRole('button', { name: 'Email me a code' }).click()
  const preview = dialog.getByRole('status').locator('code')
  await expect(preview).toHaveText(/^\d{6}$/)
  await dialog.getByLabel(/6-digit code/).fill(await preview.innerText())
  await dialog.getByRole('button', { name: 'Verify & sign in' }).click()
  await expect(page.locator('.account-trigger')).toContainText(name)
  const local = page.getByRole('button', { name: /Simulate payment/ })
  await expect(local).toContainText('$15')
  await local.click()
  await expect(page.locator('.active-plan')).toHaveText('PRO Lifetime is active')
  const access = await (await page.request.get('/api/access')).json()
  expect(access.entitlement).toBe('lifetime')
  expect(access.order.status).toBe('paid')
  expect(access.order.amount).toBe(1500)
  expect(access.operator).toBe(false)
  await page.getByRole('link', { name: 'Open editor' }).click()
  await expect(page.locator('.account-trigger')).toContainText(name)
  await page.getByRole('button', { name: 'Editorial' }).click()
  await expect(page.getByTestId('export-surface')).toHaveAttribute('data-theme', 'editorial')
  await page.locator('.inspector-tabs button').nth(1).click()
  await page.getByRole('button', { name: 'Velvet' }).click()
  await page.getByRole('checkbox', { name: 'Framed card' }).check()
  await page.locator('.signature-mode button').filter({ hasText: 'Custom' }).click()
  await page.getByLabel('Display name').fill('Cloud Studio')
  const logo = await page.locator('.brand-mark').screenshot()
  await page.getByLabel('Avatar or logo').setInputFiles({
    name: 'logo.png', mimeType: 'image/png', buffer: logo,
  })
  const surface = page.getByTestId('export-surface')
  await expect(surface.locator('.signature-logo')).toBeVisible()
  await page.locator('.inspector-pane > input[accept="image/*"]').setInputFiles({
    name: 'bg.png',
    mimeType: 'image/png',
    buffer: logo,
  })
  await page.locator('.bg-mode-grid button').nth(2).click()
  await expect(surface.locator('.surface-photo')).toHaveCSS('mask-image', /data:image/)
  await page.locator('.inspector-tabs button').first().click()
  await page.getByRole('button', { name: 'My presets' }).click()
  await page.getByLabel('Preset name').fill('Cross-device')
  await page.getByRole('button', { name: 'Save to cloud' }).click()
  await expect(page.locator('.preset-entry')).toHaveCount(1)
  await page.keyboard.press('Escape')

  // Simulate a new browser/device by clearing localStorage and IndexedDB
  await page.evaluate(async () => {
    localStorage.clear()
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('md2img-assets')
      req.onsuccess = req.onerror = req.onblocked = () => resolve()
    })
  })
  await page.reload()
  await expect(page.getByTestId('export-surface')).toHaveAttribute('data-theme', 'paper')
  const assetReads = new Set<string>()
  page.on('response', response => {
    if (response.ok() && new URL(response.url()).pathname.startsWith('/api/presets/assets/')) {
      assetReads.add(response.url())
    }
  })
  await page.locator('.quick-presets button', { hasText: 'Cross-device' }).click()
  await expect(page.getByTestId('export-surface')).toHaveAttribute('data-theme', 'editorial')
  await expect(page.getByTestId('export-surface')).toHaveAttribute('data-framed', 'true')
  await expect(page.getByTestId('export-surface').locator('[data-export-signature]')).toContainText('Cloud Studio')
  await expect(page.getByTestId('export-surface')).toHaveAttribute('data-md2img-background-asset-id', /^cloud-/)
  await expect(surface.locator('.signature-logo')).toBeVisible()
  await expect(surface.locator('.surface-photo')).toHaveCSS('mask-image', /data:image/)
  expect(assetReads.size).toBe(2)
  await page.locator('.top-export').click()
  await page.locator('[data-format=webp]').click()
  const download = page.waitForEvent('download')
  await page.locator('.export-now').click()
  expect((await download).suggestedFilename()).toMatch(/\.webp$/)
  await page.keyboard.press('Escape')
  expect(pages).toEqual(['/en/pricing/', '/en/', '/en/'])
  const records = await context.newPage()
  await records.goto('/zh/settings/payments')
  await expect(records).toHaveURL(/\/zh\/settings\/payments$/)
  await expect(records.getByRole('main')).toContainText('MarkGleam PRO')
  // 首屏 HTML 已有订单。验证交互加载完成并能重新读取账单后再离开页面。
  const refreshed = records.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/session' && response.ok(),
  )
  await records.getByRole('button', { name: '刷新', exact: true }).click()
  await refreshed
  await expect(records.getByRole('main')).toContainText(access.order.id)
  await records.goto('/en/')
  await expect(records.locator('.account-trigger')).toContainText(name)
  await page.locator('.account-trigger').click()
  await expect(dialog.getByRole('link', { name: 'Admin' })).toHaveCount(0)
  // 已结清的订单号只在订单记录中展示，头像菜单保留入口和会员状态。
  await expect(dialog.getByText(access.order.id)).toHaveCount(0)
  await expect(dialog.getByRole('link', { name: 'Payment history' })).toHaveAttribute('href', '/settings/payments')
  await expect(dialog).toContainText('PRO Lifetime')
  await dialog.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.locator('.account-trigger')).toContainText('Sign in')
  await expect(records.locator('.account-trigger')).toContainText('Sign in')
  await expect(page.getByTestId('export-surface')).toHaveAttribute('data-theme', 'paper')
  const signedOut = await (await page.request.get('/api/access')).json()
  expect(signedOut.user).toBeNull()
  expect(signedOut.entitlement).toBe('free')
})

test('关闭销售时仍展示本人待付单，禁止再次建单', async ({ page }) => {
  await page.route('**/api/access', (route) =>
    route.fulfill({
      json: {
        user: { id: 'u', name: 'Luna', email: 'luna@example.invalid' },
        plan: { id: 'pro-lifetime', price: 1900 },
        checkouts: [],
        salesPaused: true,
        sandbox: false,
        order: {
          id: 'existing',
          status: 'pending',
          paymentProvider: 'creem',
          currency: 'USD',
          amount: 1500,
        },
        oauth: [],
        entitlement: 'free',
      },
    }),
  )
  await page.route('**/api/payments/status', (route) =>
    route.fulfill({ json: { status: 'unconfirmed' } }),
  )
  await page.goto('/en/pricing/')
  await expect(page.locator('.is-pro .pricing-price')).toContainText('$19')
  const actions = page.locator('.payment-actions')
  await expect(actions).toContainText('Sales are paused')
  await expect(actions).toContainText('$15')
  await expect(actions).toContainText('existing')
  await expect(actions.getByRole('button', { name: 'Refresh status' })).toBeVisible()
  await expect(actions.getByRole('button', { name: /Pay \$|Resume checkout/ })).toHaveCount(0)
})

test('日文隐私页保存浏览器偏好，账户页主题与编辑器一致', async ({ page }) => {
  await page.goto('/ja/privacy/')
  const settings = page.locator('.privacy-preferences')
  await settings.getByRole('checkbox').first().uncheck()
  await expect(settings.getByLabel(/Google Analytics/)).not.toBeChecked()
  await settings.getByRole('button', { name: '設定を保存' }).click()
  await expect(settings.getByRole('status')).toHaveText('保存しました')
  await page.goto('/en/privacy/')
  await expect(settings.getByRole('checkbox').first()).not.toBeChecked()
  await page.goto('/zh/help')
  await page.getByTitle('切换主题').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.goto('/en/')
  await expect(page.locator('.app-shell')).toHaveAttribute('data-appearance', 'dark')
})

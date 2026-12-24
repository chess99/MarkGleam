import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const user = { id: 'u1', name: 'Luna', email: 'luna@example.com' }
async function mock(page: Page, plan: 'guest' | 'free' | 'pro' = 'guest') {
  await page.route('**/api/config', (route) =>
    route.fulfill({
      json: {
        authProviders: { google: true, github: true, email: true },
        payments: { stripe: true, alipay: true, wechat: true },
      },
    }),
  )
  await page.route('**/api/me', (route) =>
    route.fulfill({
      json:
        plan === 'guest'
          ? { user: null, membership: null }
          : { user, membership: { plan, expiresAt: null } },
    }),
  )
}
for (const [locale, amount, currency, home] of [
  ['', '¥69', 'CNY', '/'],
  ['/en', '$15', 'USD', '/en/'],
  ['/ja', '$15', 'USD', '/ja/'],
]) {
  test('lifetime pricing and home link ' + currency + locale, async ({ page }) => {
    await mock(page)
    await page.goto(locale + '/pricing/')
    const price = page.locator('.is-pro .pricing-price')
    await expect(price).toContainText(amount)
    await expect(price).toContainText(currency)
    await expect(page.locator('.pricing-nav .brand')).toHaveAttribute('href', home)
    await page.locator('.account-trigger').click()
    await expect(page.getByRole('dialog')).toContainText('Google')
    await expect(page.locator('input[type=email]')).toBeVisible()
    await expect(page.getByRole('dialog')).not.toContainText(/领取|claim/i)
  })
}
test('mobile header exposes PRO and pricing keeps dark appearance', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await mock(page, 'free')
  await page.goto('/en/')
  await page.locator('a.pricing-link').click()
  await page.getByRole('button', { name: 'Toggle appearance' }).click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'dark')
  await expect(page.locator('.pricing-page')).toHaveCSS('color', 'rgb(238, 241, 244)')
  await expect(page.locator('.pricing-page')).toBeVisible()
  expect(
    await page.locator('.pricing-page').evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBeTruthy()
  await page.locator('.account-trigger').click()
  await expect(page.getByText(user.email)).toBeVisible()
})
test('checkout uses server channel and never unlocks by URL', async ({ page }) => {
  await mock(page, 'free')
  await page.route('**/api/payments/stripe/session', (route) =>
    route.fulfill({ status: 503, json: {} }),
  )
  await page.goto('/en/pricing/?checkout=fake')
  const request = page.waitForRequest('**/api/payments/stripe/session')
  await page.getByRole('button', { name: 'Pay $15' }).click()
  expect((await request).postDataJSON()).toMatchObject({
    amount: 1500,
    currency: 'USD',
    locale: 'en',
  })
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.locator('.active-plan')).toHaveCount(0)
})
test('creator style, brand, JSON round trip and clean export reset', async ({ page }) => {
  await mock(page, 'pro')
  await page.goto('/en/')
  const signature = page.locator('[data-export-signature]')
  await page.getByRole('button', { name: 'Editorial' }).click()
  await page.locator('.inspector-tabs button').nth(1).click()
  await page.getByRole('button', { name: 'Aurora' }).click()
  await page.locator('.signature-mode button').filter({ hasText: 'Custom' }).click()
  await page.getByLabel('Display name').fill('Morning Studio')
  await page.getByLabel('Handle or website').fill('@morning')
  await expect(signature).toContainText('Morning Studio')
  await expect(signature).not.toContainText('MarkGleam')
  await page.locator('.signature-style-grid button').nth(2).click()
  await expect(signature).toContainText('@morning')
  await page.locator('.inspector-tabs button').first().click()
  await page.getByRole('button', { name: 'My presets' }).click()
  await page.getByLabel('Preset name').fill('Newsletter')
  await page.getByRole('button', { name: 'Save style' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export Newsletter' }).click()
  const json = await readFile(await (await download).path(), 'utf8')
  const style = JSON.parse(json)
  expect(style.themeId).toBe('editorial')
  expect(style.canvas.gradient).toBe(4)
  expect(style.markdown).toBeUndefined()
  expect(style.export.filename).toBeUndefined()
  await page.locator('.preset-manager input[type=file]').setInputFiles({
    name: 'settings.json',
    mimeType: 'application/json',
    buffer: Buffer.from(json),
  })
  await expect(page.locator('.preset-entry')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await page.locator('.theme-card').first().click()
  await page.locator('.quick-presets button').first().click()
  await expect(page.getByTestId('export-surface')).toHaveAttribute('data-theme', 'editorial')
  await page.locator('.inspector-tabs button').nth(1).click()
  await page.locator('.signature-mode button').filter({ hasText: 'No mark' }).click()
  await page.locator('.inspector-footer button').click()
  await expect(signature).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.account-trigger')).toContainText('Luna')
  await expect(signature).toHaveCount(0)
})
test('PRO cover and custom signature render to PDF', async ({ page }) => {
  await mock(page, 'pro')
  await page.goto('/en/')
  await page.locator('.top-export').click()
  await page.locator('.signature-mode button').filter({ hasText: 'Custom' }).click()
  await page.getByLabel('Display name').fill('Atlas')
  await page.locator('[data-format=pdf]').click()
  await page.getByLabel('Add a cover page').check()
  await page.getByLabel('Cover title').fill('Atlas · Issue 01')
  const download = page.waitForEvent('download')
  await page.locator('.export-now').click()
  const file = await readFile(await (await download).path())
  expect(file.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThanOrEqual(2)
})

test('a returning customer waits for the account grant before entering PRO', async ({ page }) => {
  await mock(page, 'free')
  let verified = false
  await page.route('**/api/me', (route) =>
    route.fulfill({
      json: {
        user,
        membership: { plan: verified ? 'pro' : 'free', expiresAt: null },
        order: {
          id: 'bound',
          status: verified ? 'paid' : 'pending',
          provider: 'stripe',
          currency: 'USD',
          amount: 1500,
          expiresAt: Date.now() + 60000,
        },
      },
    }),
  )
  await page.route('**/api/payments/stripe/verify', (route) => {
    verified = true
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/en/pricing/?checkout=bound')
  await expect(page.locator('.active-plan')).toContainText('PRO Lifetime is active')
  await expect(page.getByRole('button', { name: 'Pay $15' })).toHaveCount(0)
})

test('a saved creator theme and signature fall back to free on logout', async ({ page }) => {
  await mock(page, 'pro')
  await page.goto('/en/')
  await page.getByRole('button', { name: 'Desktop', exact: true }).click()
  await page.locator('.inspector-tabs button').nth(1).click()
  await page.locator('.signature-mode button').nth(2).click()
  await page.getByLabel('Display name').fill('Personal')
  await page.getByLabel('Avatar or logo').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: await page.locator('.brand-mark').screenshot(),
  })
  await expect(page.getByTestId('export-surface').locator('.signature-logo')).toBeVisible()
  await mock(page, 'guest')
  await page.reload()
  await expect(page.getByTestId('export-surface')).toHaveAttribute('data-theme', 'paper')
  await expect(page.locator('[data-export-signature]')).toContainText('MarkGleam')
  await expect(page.locator('[data-export-signature]')).not.toContainText('Personal')
})

test('free theme and gradient trials stay local to the tab and restore on export', async ({
  page,
}) => {
  await mock(page)
  await page.goto('/en/')
  const canvas = page.getByTestId('export-surface')
  await page.getByRole('button', { name: 'Desktop', exact: true }).click()
  await expect(canvas).toHaveAttribute('data-theme', 'window')
  await page.locator('.inspector-tabs button').nth(1).click()
  await page.getByRole('button', { name: 'Aurora' }).click()
  await expect(canvas).toHaveCSS('background-image', /linear-gradient/)
  const saved = await page.evaluate(
    () => JSON.parse(localStorage.getItem('md2img-state-v1')!).state,
  )
  expect(saved.themeId).toBe('paper')
  expect(saved.canvas.gradient).toBeUndefined()
  await page.locator('.top-export').click()
  await expect(page.locator('.export-now')).toHaveCount(0)
  await page.getByRole('button', { name: 'Restore original style for free export' }).click()
  await expect(page.locator('.export-now')).toBeEnabled()
  await expect(canvas).toHaveAttribute('data-theme', 'paper')
  await expect(canvas).toHaveCSS('background-image', 'none')
})

test('switches a pending desktop order to a different mobile checkout only after confirmation', async ({
  page,
}) => {
  await mock(page, 'free')
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'userAgent', { value: 'Android Mobile' }),
  )
  let canceled = false
  const order = {
    id: 'a'.repeat(32),
    currency: 'CNY',
    mode: 'pc',
    locale: 'zh-CN',
    provider: 'wechat',
    amount: 6900,
    createdAt: Date.now(),
    expiresAt: Date.now() + 1800000,
  }
  await page.route('**/api/me', (r) =>
    r.fulfill({
      json: {
        user,
        membership: { plan: 'free' },
        order: { ...order, status: canceled ? 'canceled' : 'pending' },
      },
    }),
  )
  await page.route('**/api/payments/wechat/cancel', (r) => {
    expect(r.request().postDataJSON()).toEqual({ orderId: order.id })
    canceled = true
    return r.fulfill({ json: { status: 'canceled' } })
  })
  await page.goto('/pricing/')
  await expect(page.getByText(/另一种设备/)).toBeVisible()
  await page.getByText('取消订单或更换支付方式').click()
  await page.getByText('保留订单').click()
  expect(canceled).toBe(false)
  await page.getByText('取消订单或更换支付方式').click()
  await page.getByText('确认取消').click()
  await expect(page.getByRole('button', { name: /支付宝/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /微信支付/ })).toBeVisible()
})

test('account deletion requires matching email and no pending payment', async ({ page }) => {
  await mock(page, 'pro')
  await page.goto('/en/pricing/')
  await page.locator('.account-trigger').click()
  await page.getByText('Delete account', { exact: true }).click()
  const deleteButton = page.getByRole('button', { name: 'Permanently delete account' })
  await expect(deleteButton).toBeDisabled()
  await page.getByLabel('Type your account email to confirm').fill('other@example.com')
  await expect(deleteButton).toBeDisabled()
  await page.getByLabel('Type your account email to confirm').fill(user.email)
  await expect(deleteButton).toBeEnabled()
  await page.route('**/api/auth/delete-user', (route) => route.fulfill({ json: { success: true } }))
  const request = page.waitForRequest('**/api/auth/delete-user')
  await deleteButton.click()
  expect((await request).headers()['x-confirm-account']).toBe(encodeURIComponent(user.email))
})

test('pricing previews creator themes and links localized public policies', async ({ page }) => {
  await mock(page)
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('/ja/pricing/')
  await page.getByRole('button', { name: 'デスクトップ', exact: true }).click()
  await page.getByRole('button', { name: 'PDF 表紙' }).click()
  await expect(page.locator('.showcase-cover')).toHaveAttribute('data-theme', 'window')
  await expect(page.locator('.showcase-cover')).toContainText('Mika Ito')
  await page.locator('.policy-links a').filter({ hasText: '返金ポリシー' }).click()
  await expect(page).toHaveURL(/\/ja\/refund-policy\//)
  await expect(page.getByRole('heading', { name: '返金ポリシー' })).toBeVisible()
  await expect(page.locator('.policy-page')).toContainText('14 日以内')
  await expect(page.locator('a[href="mailto:support@markgleam.com"]')).toBeVisible()
  expect(
    await page.locator('.policy-page').evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBeTruthy()
})

test('previewing a creator theme offers the original style for batch exports', async ({ page }) => {
  await mock(page)
  await page.goto('/en/batch-markdown-to-image/')
  await page
    .locator('input[type=file][multiple]')
    .setInputFiles({ name: 'note.md', mimeType: 'text/markdown', buffer: Buffer.from('# Preview') })
  await page.locator('.inspector-tabs button').first().click()
  await page.getByRole('button', { name: 'Editorial', exact: true }).click()
  await page.getByRole('button', { name: 'Export PNG ZIP' }).click()
  const button = page.getByRole('button', { name: 'Restore original style for free export' })
  await expect(button).toBeVisible()
  const [zip] = await Promise.all([page.waitForEvent('download'), button.click()])
  expect(zip.suggestedFilename()).toBe('markgleam-batch.zip')
  await expect(page.locator('#md2img-batch-export-surface')).toHaveAttribute('data-theme', 'paper')
})

test('timed-out QR polling offers a manual check inside the dialog', async ({ page }) => {
  await mock(page, 'free')
  await page.clock.install()
  const order = {
    id: 'b'.repeat(32),
    currency: 'CNY',
    mode: 'pc',
    locale: 'zh-CN',
    provider: 'wechat',
    amount: 6900,
    createdAt: Date.now(),
    status: 'pending',
    expiresAt: Date.now() + 1800000,
  }
  await page.route('**/api/me', (r) =>
    r.fulfill({ json: { user, membership: { plan: 'free' }, order } }),
  )
  await page.route('**/api/payments/wechat/session', (r) =>
    r.fulfill({
      json: {
        orderId: order.id,
        qr: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',
      },
    }),
  )
  await page.goto('/pricing/')
  await page.getByRole('button', { name: /继续付款/ }).click()
  const qr = page.getByRole('dialog', { name: '微信扫码支付' })
  await expect(qr).toBeVisible()
  await page.clock.runFor(85000)
  await expect(qr.getByText(/自动查询已暂停/)).toBeVisible()
  await expect(qr.getByRole('button', { name: '刷新状态' })).toBeEnabled()
})

test('Creem-only USD checkout posts to Creem and CNY page links to USD fallback', async ({
  page,
}) => {
  await page.route('**/api/config', (route) =>
    route.fulfill({
      json: {
        authProviders: { google: true, github: true, email: true },
        payments: { creem: true, stripe: false, alipay: false, wechat: false },
      },
    }),
  )
  await page.route('**/api/me', (route) =>
    route.fulfill({ json: { user, membership: { plan: 'free', expiresAt: null } } }),
  )
  await page.route('**/api/payments/creem/session', (route) =>
    route.fulfill({ status: 503, json: { error: 'payment_failed' } }),
  )
  await page.goto('/pricing/')
  await expect(page.getByRole('link', { name: /使用美元支付 · USD \$15/ })).toBeVisible()
  await page.goto('/en/pricing/')
  const req = page.waitForRequest('**/api/payments/creem/session')
  await page.getByRole('button', { name: 'Pay $15' }).click()
  expect((await req).postDataJSON()).toMatchObject({ amount: 1500, currency: 'USD', locale: 'en' })
})

test('standalone policy page preserves dark appearance and signing into PRO hides preview exit', async ({
  page,
}) => {
  await mock(page, 'free')
  await page.goto('/en/')
  await page.getByRole('button', { name: 'Switch to dark interface' }).click()
  await page.goto('/en/privacy/')
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'dark')

  await page.goto('/en/')
  await page.getByRole('button', { name: 'Editorial', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Exit PRO preview' })).toBeVisible()

  await page.route('**/api/me', (route) =>
    route.fulfill({ json: { user, membership: { plan: 'pro', expiresAt: null } } }),
  )
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('button', { name: 'Exit PRO preview' })).toHaveCount(0)
})

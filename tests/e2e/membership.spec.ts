import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const user = { id: 'u1', name: 'Luna', email: 'luna@example.com' }
const access = {
  oauth: ['google', 'github'],
  emailOtp: true,
  checkouts: ['creem'],
  entitlement: 'free',
  salesPaused: false,
  sandbox: false,
  selfServiceDeletion: true,
  site: {},
  plan: { id: 'pro-lifetime', price: 1500, credits: 0 },
  membership: null,
  order: null,
}
async function mock(page: Page, plan: 'guest' | 'free' | 'pro' = 'guest') {
  const cloudPresets: Record<string, unknown>[] = []
  await page.route('**/api/presets', (route) => {
    if (plan === 'guest') return route.fulfill({ status: 401, json: { error: 'auth' } })
    return route.fulfill({
      json: {
        pro: plan === 'pro',
        ownerId: user.id,
        hasImageStorage: true,
        limits: { maxPresets: 20, maxAssets: 20, maxTotalBytes: 15 * 1024 * 1024, maxBgBytes: 1_572_864, maxAvatarBytes: 262_144 },
        usage: { presets: cloudPresets.length, assets: 0, bytes: 0 },
        items: cloudPresets,
      },
    })
  })
  await page.route('**/api/presets/save', (route) => {
    if (plan !== 'pro') return route.fulfill({ status: 403, json: { error: 'pro' } })
    const body = route.request().postDataJSON()
    const now = Date.now()
    const item = {
      id: body.id ?? crypto.randomUUID(),
      name: body.name,
      schemaVersion: 1,
      config: body.config,
      bgAssetId: body.bgAssetId ?? null,
      avatarAssetId: body.avatarAssetId ?? null,
      createdAt: now,
      updatedAt: now,
    }
    const idx = cloudPresets.findIndex((entry) => entry.id === item.id)
    if (idx >= 0) cloudPresets[idx] = item
    else cloudPresets.unshift(item)
    return route.fulfill({ status: idx >= 0 ? 200 : 201, json: item })
  })
  await page.route('**/api/presets/delete', (route) => {
    const body = route.request().postDataJSON()
    const idx = cloudPresets.findIndex((entry) => entry.id === body.id)
    if (idx >= 0) cloudPresets.splice(idx, 1)
    return route.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/access', (route) =>
    route.fulfill({
      json: {
        ...access,
        user: plan === 'guest' ? null : user,
        entitlement: plan === 'pro' ? 'lifetime' : 'free',
        order:
          plan === 'pro'
            ? {
                id: 'paid',
                amount: 1500,
                currency: 'USD',
                paymentProvider: 'creem',
                createdAt: Date.now(),
                status: 'paid',
              }
            : null,
      },
    }),
  )
  await page.route('**/api/actions/billing.checkout', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      planId: 'pro-lifetime',
      expectedPrice: 1500,
      expectedCredits: 0,
      expectedCnyPrice: 0,
    })
    return route.fulfill({
      json: {
        order: {
          id: 'checkout',
          planId: 'pro-lifetime',
          amount: 1500,
          currency: 'USD',
          status: 'pending',
        },
      },
    })
  })
}
for (const [locale, amount, currency, home] of [
  ['', '$15', 'USD', '/'],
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
  test('优惠码输入框在桌面和窄屏都占据主要空间 ' + home, async ({ page }) => {
    await mock(page, 'free')
    await page.goto(locale + '/pricing/')
    const offer = page.locator('.promo-offer')
    await offer.locator('summary').click()
    const code = offer.getByRole('textbox')
    const apply = offer.getByRole('button')
    const form = offer.locator('form')
    await expect(apply).toBeDisabled()
    await code.fill('SAVE20')
    await expect(apply).toBeEnabled()
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await form.scrollIntoViewIfNeeded()
      await expect(code).toBeInViewport()
      await expect(apply).toBeInViewport()
      expect(await code.evaluate(el => el.clientWidth)).toBeGreaterThan(
        (await form.evaluate(el => el.clientWidth)) / 2,
      )
      expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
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
  await page.route('**/api/payments/creem/session', (route) =>
    route.fulfill({ status: 503, json: {} }),
  )
  await page.goto('/en/pricing/?checkout=fake')
  const request = page.waitForRequest('**/api/payments/creem/session')
  await page.getByRole('button', { name: 'Pay $15' }).click()
  expect((await request).postDataJSON()).toMatchObject({
    orderId: 'checkout',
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
  await page.getByRole('button', { name: 'Velvet' }).click()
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
  await page.getByRole('button', { name: 'Save to cloud' }).click()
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
  await page.route('**/api/access', (route) =>
    route.fulfill({
      json: {
        user,
        ...access,
        entitlement: verified ? 'lifetime' : 'free',
        order: {
          id: 'bound',
          planId: 'pro-lifetime',
          status: verified ? 'paid' : 'pending',
          paymentProvider: 'creem',
          currency: 'USD',
          amount: 1500,
          expiresAt: Date.now() + 60000,
        },
      },
    }),
  )
  await page.route('**/api/payments/status', (route) => {
    verified = true
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/en/pricing/?checkout=bound')
  await expect(page.locator('.active-plan')).toContainText('PRO Lifetime is active')
  await expect(page.getByRole('button', { name: 'Pay $15' })).toHaveCount(0)
})

test('a saved creator theme and signature fall back to free on sign out', async ({ page }) => {
  await mock(page, 'pro')
  await page.goto('/en/')
  await page.getByRole('button', { name: 'Studio', exact: true }).click()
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
  await page.route('**/api/auth/logout', (route) => route.fulfill({ json: { ok: true } }))
  await page.reload()
  await mock(page, 'pro')
  await page.reload()
  await page.locator('.account-trigger').click()
  await mock(page, 'guest')
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click()
  await expect(page.locator('#md2img-export-surface')).toHaveAttribute('data-theme', 'paper')
  await expect(page.locator('[data-export-signature]')).toContainText('MarkGleam')
  await expect(page.locator('[data-export-signature]')).not.toContainText('Personal')
})

test('free PRO previews persist, export falls back cleanly, and checkout return keeps all settings', async ({
  page,
}) => {
  await mock(page)
  await page.goto('/en/')
  const canvas = page.getByTestId('export-surface')
  await page.getByRole('button', { name: 'Studio', exact: true }).click()
  await expect(canvas).toHaveAttribute('data-theme', 'window')
  await page.locator('.inspector-tabs button').nth(1).click()
  await page.getByRole('button', { name: 'Velvet' }).click()
  await expect(canvas).toHaveCSS('background-image', /linear-gradient/)
  await page.locator('.signature-mode button').filter({ hasText: 'Custom' }).click()
  await page.getByLabel('Display name').fill('Morning Studio')
  await expect(canvas.locator('[data-export-signature]')).toContainText('Morning Studio')

  await page.reload()
  await expect(canvas).toHaveAttribute('data-theme', 'window')
  await expect(canvas).toHaveCSS('background-image', /linear-gradient/)
  await expect(canvas.locator('[data-export-signature]')).toContainText('Morning Studio')

  await page.locator('.top-export').click()
  await expect(page.locator('.pro-export-gate')).toBeVisible()
  await expect(page.locator('.pro-export-gate .primary-button')).toBeInViewport()
  await expect(page.locator('.pro-export-gate .asset-button')).toBeInViewport()
  await expect(page.locator('.export-now')).toHaveCount(0)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Export free style/ }).click()
  await download
  await expect(canvas).toHaveAttribute('data-theme', 'paper')
  await expect(canvas).toHaveCSS('background-image', 'none')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Show PRO preview' }).click()
  await expect(canvas).toHaveAttribute('data-theme', 'window')
  await expect(canvas.locator('[data-export-signature]')).toContainText('Morning Studio')

  // Checkout return preservation from a deep tool route
  await page.goto('/en/markdown-to-pdf/')
  await page.locator('.inspector-tabs button').nth(1).click()
  await page.getByRole('spinbutton', { name: 'Width' }).fill('968')
  await page.locator('.inspector-tabs button').first().click()
  await page.getByRole('button', { name: 'Editorial', exact: true }).click()
  await page.locator('.top-export').click()
  await page.getByLabel('Add a cover page').check()
  await page.getByLabel('Cover title').fill('Atlas · Issue 01')
  await page.getByLabel('Paper', { exact: true }).selectOption('letter')
  const upgradeLink = page.getByRole('link', { name: /Upgrade to PRO & export/ })
  await expect(upgradeLink).toHaveAttribute(
    'href',
    '/en/pricing/?returnTo=%2Fen%2Fmarkdown-to-pdf%2F',
  )
  await upgradeLink.click()
  await expect(page).toHaveURL(/\/en\/pricing\/\?returnTo=%2Fen%2Fmarkdown-to-pdf%2F/)
  await mock(page, 'pro')
  await page.reload()
  await page.getByRole('link', { name: 'Open editor' }).click()
  await expect(page).toHaveURL(/\/en\/markdown-to-pdf\/$/)
  await expect(page.getByTestId('export-surface')).toHaveAttribute('data-theme', 'editorial')
  await expect(page.getByTestId('export-surface').locator('[data-export-signature]')).toContainText('Morning Studio')
  await page.locator('.top-export').click()
  await expect(page.getByLabel('Add a cover page')).toBeChecked()
  await expect(page.getByLabel('Cover title')).toHaveValue('Atlas · Issue 01')
  await expect(page.getByTestId('export-surface')).toHaveCSS('width', '968px')
  await expect(page.getByLabel('Paper', { exact: true })).toHaveValue('letter')
  await expect(page.locator('.export-now')).toBeEnabled()
})

test('an unbound order can be canceled on mobile before buying again', async ({ page }) => {
  await mock(page, 'free')
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'userAgent', { value: 'Android Mobile' }),
  )
  let canceled = false
  const order = {
    id: 'a'.repeat(32),
    planId: 'pro-lifetime',
    currency: 'USD',
    amount: 1500,
    createdAt: Date.now(),
    expiresAt: Date.now() + 1800000,
  }
  await page.route('**/api/access', (r) =>
    r.fulfill({
      json: {
        user,
        ...access,
        order: { ...order, status: canceled ? 'canceled' : 'pending' },
      },
    }),
  )
  await page.route('**/api/payments/status', (r) => r.fulfill({ json: { status: 'unconfirmed' } }))
  await page.route('**/api/payments/cancel', (r) => {
    expect(r.request().postDataJSON()).toEqual({ orderId: order.id })
    canceled = true
    return r.fulfill({ json: { status: 'canceled' } })
  })
  await page.goto('/pricing/')
  await expect(page.getByText(/等待付款确认/)).toBeVisible()
  await page.getByRole('button', { name: '取消待付款订单', exact: true }).click()
  await page.getByText('保留订单').click()
  expect(canceled).toBe(false)
  await page.getByRole('button', { name: '取消待付款订单', exact: true }).click()
  await page.getByText('确认取消').click()
  await expect(page.getByRole('button', { name: /支付宝|微信支付/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '购买 $15' })).toBeVisible()
})

test('账户菜单将删除账户引导至安全设置，不与退出登录并列', async ({ page }) => {
  await mock(page, 'pro')
  await page.goto('/en/pricing/')
  await page.locator('.account-trigger').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('link', { name: 'Security' })).toHaveAttribute('href', '/settings/security')
  await expect(dialog.getByText('Delete account')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Sign out' })).toBeVisible()
})

test('pricing previews creator themes and links localized public policies', async ({ page }) => {
  await mock(page)
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('/ja/pricing/')
  await page.getByRole('button', { name: 'スタジオ', exact: true }).click()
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
  await expect(page.locator('.pro-details a.primary-button')).toHaveAttribute('target', '_blank')
  const button = page.getByRole('button', { name: /Export free style/ })
  await expect(button).toBeVisible()
  const [zip] = await Promise.all([page.waitForEvent('download'), button.click()])
  expect(zip.suggestedFilename()).toBe('markgleam-batch.zip')
  await expect(page.locator('#md2img-batch-export-surface')).toHaveAttribute('data-theme', 'paper')
  await expect(page.locator('#md2img-export-surface')).toHaveAttribute('data-theme', 'paper')
  await expect(page.getByRole('button', { name: 'Show PRO preview' })).toBeVisible()
})

test('processing payments stay locked while the buyer can refresh', async ({ page }) => {
  await mock(page, 'free')
  const order = {
    id: 'b'.repeat(32),
    currency: 'USD',
    locale: 'en',
    paymentProvider: 'creem',
    amount: 1500,
    createdAt: Date.now(),
    status: 'pending',
    paymentProcessing: true,
    expiresAt: null,
  }
  await page.route('**/api/access', (r) => r.fulfill({ json: { ...access, user, order } }))
  await page.route('**/api/payments/status', (r) => r.fulfill({ json: { status: 'processing' } }))
  await page.goto('/pricing/')
  await expect(page.getByText(/正在核对付款/)).toBeVisible()
  await expect(page.getByRole('button', { name: /继续付款|取消待付款订单|购买/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '刷新状态' })).toBeEnabled()
})

test('all three languages use Creem without a language switch or a direct payment option', async ({
  page,
}) => {
  await mock(page, 'free')
  await page.route('**/api/payments/creem/session', (route) =>
    route.fulfill({ status: 503, json: { error: 'payment_failed' } }),
  )
  await page.goto('/pricing/')
  for (const [path, locale] of [
    ['/pricing/', 'zh'],
    ['/en/pricing/', 'en'],
    ['/ja/pricing/', 'ja'],
  ]) {
    await page.goto(path)
    const req = page.waitForRequest('**/api/payments/creem/session')
    await page.locator('.payment-actions .primary-button').click()
    expect((await req).postDataJSON()).toMatchObject({ orderId: 'checkout', locale })
    await expect(page.locator('.pricing-page')).not.toContainText('¥69')
    await expect(page.locator('.pricing-page')).not.toContainText('Stripe')
  }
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
  await expect(page.getByRole('button', { name: 'Hide PRO preview' })).toBeVisible()

  await mock(page, 'pro')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('button', { name: 'Hide PRO preview' })).toHaveCount(0)
})

test('a free local preset can be previewed without uploading or unlocking PRO export', async ({ page }) => {
  await mock(page)
  const posts: string[] = []
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().includes('/api/presets')) posts.push(req.url())
  })
  await page.goto('/en/')
  await page.getByRole('button', { name: 'Editorial', exact: true }).click()
  await page.getByRole('button', { name: 'My presets' }).click()
  await page.getByLabel('Preset name').fill('My layout')
  await page.getByRole('button', { name: 'Save locally' }).click()
  await expect(page.locator('.preset-entry')).toContainText('Local')
  await page.keyboard.press('Escape')
  await page.locator('.theme-card').first().click()
  await page.reload()
  await page.locator('.quick-presets button', { hasText: 'My layout' }).click()
  await expect(page.getByTestId('export-surface')).toHaveAttribute('data-theme', 'editorial')
  await page.locator('.top-export').click()
  await expect(page.locator('.pro-export-gate')).toBeVisible()
  expect(posts).toEqual([])
})

test('missing image storage cannot silently save a preset without its logo', async ({ page }) => {
  await mock(page, 'pro')
  await page.route('**/api/presets', route => route.fulfill({ json: {
    ownerId: user.id, pro: true, hasImageStorage: false, items: [],
    usage: { presets: 0, assets: 0, bytes: 0 },
    limits: { maxPresets: 20, maxAssets: 20, maxTotalBytes: 15 * 1024 * 1024 },
  }}))
  await page.goto('/en/')
  await page.locator('.inspector-tabs button').nth(1).click()
  await page.locator('.signature-mode button').nth(2).click()
  await page.getByLabel('Avatar or logo').setInputFiles({
    name: 'logo.png', mimeType: 'image/png', buffer: await page.locator('.brand-mark').screenshot(),
  })
  await expect(page.locator('[data-export-signature] .signature-logo')).toBeVisible()
  await page.locator('.inspector-tabs button').first().click()
  await page.getByRole('button', { name: 'My presets' }).click()
  await page.getByLabel('Preset name').fill('My logo')
  await expect(page.getByRole('button', { name: 'Save to cloud' })).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('Cloud image storage is unavailable')
  await expect(page.getByRole('button', { name: 'Save locally' })).toBeEnabled()
})

test('gradient photo export keeps the original image and its alpha mask', async ({ page }) => {
  await mock(page, 'pro')
  await page.goto('/en/')
  await page.locator('.inspector-tabs button').nth(1).click()
  await page.locator('.inspector-pane > input[accept="image/*"]').setInputFiles({
    name: 'red.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#ff0000"/></svg>'),
  })
  await page.locator('.bg-mode-grid button').nth(1).click()
  await page.locator('.top-export').click()
  const download = page.waitForEvent('download')
  await page.locator('.export-now').click()
  const data = await readFile(await (await download).path())
  const [left, right] = await page.evaluate(async src => {
    const image = new Image()
    image.src = src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = 60
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    return [0.05, 0.95].map(x => ctx.getImageData(x * canvas.width, 44, 1, 1).data[1])
  }, 'data:image/png;base64,' + data.toString('base64'))
  expect(left).toBeLessThan(10)
  expect(right).toBeGreaterThan(230)
})

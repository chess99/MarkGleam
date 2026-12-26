import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const user = { id: 'u1', name: 'Luna', email: 'luna@example.com' }
const plan = { id: 'pro-lifetime', name: 'MarkGleam PRO', price: 1500, cnyPrice: 6900, credits: 0 }
function snapshot(status: 'guest' | 'free' | 'pro', overrides: object = {}) {
  return {
    user: status === 'guest' ? null : user,
    operator: false,
    membership: null,
    order: null,
    entitlement: status === 'pro' ? 'lifetime' : 'free',
    plan,
    sandbox: false,
    salesPaused: false,
    selfServiceDeletion: true,
    oauth: ['google', 'github'],
    emailOtp: true,
    checkouts: ['stripe', 'alipay', 'wechat'],
    ...overrides,
  }
}
async function mock(page: Page, status: 'guest' | 'free' | 'pro' = 'guest') {
  await page.route('**/api/access', (route) => route.fulfill({ json: snapshot(status) }))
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
  await page.route('**/api/actions/billing.checkout', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      planId: plan.id,
      expectedPrice: 1500,
      expectedCnyPrice: 6900,
      expectedCredits: 0,
    })
    expect(await route.request().headerValue('idempotency-key')).toBeTruthy()
    await route.fulfill({
      json: { order: { id: 'site-order', planId: plan.id, status: 'pending' } },
    })
  })
  await page.route('**/api/payments/stripe/session', (route) =>
    route.fulfill({ status: 503, json: {} }),
  )
  await page.goto('/en/pricing/?checkout=fake')
  const request = page.waitForRequest('**/api/payments/stripe/session')
  await page.getByRole('button', { name: 'Pay $15' }).click()
  expect((await request).postDataJSON()).toEqual({ orderId: 'site-order', locale: 'en' })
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
  await page.route('**/api/access', (route) =>
    route.fulfill({
      json: snapshot(verified ? 'pro' : 'free', {
        order: {
          id: 'bound',
          planId: plan.id,
          status: verified ? 'paid' : 'pending',
          paymentProvider: 'stripe',
          currency: 'USD',
          amount: 1500,
          createdAt: Date.now(),
        },
      }),
    }),
  )
  await page.route('**/api/payments/status', (route) => {
    expect(route.request().postDataJSON()).toEqual({ orderId: 'bound' })
    verified = true
    return route.fulfill({ json: { status: 'paid' } })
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

import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import product from '../../saas/src/product.json' with { type: 'json' }

test('站点署名只在页面中显示，不进入作品', async ({ page }) => {
  const link = page.getByRole('link', { name: 'Powered by TenonBox', exact: true })
  for (const path of ['/', '/en/pricing/', '/ja/pricing/', '/zh/privacy']) {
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
}) => {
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
  await page.locator('.top-export').click()
  await page.locator('[data-format=webp]').click()
  const download = page.waitForEvent('download')
  await page.locator('.export-now').click()
  expect((await download).suggestedFilename()).toMatch(/\.webp$/)
  await page.keyboard.press('Escape')
  expect(pages).toEqual(['/en/pricing/', '/en/'])
  const records = await context.newPage()
  await records.goto('/zh/settings/payments')
  await expect(records).toHaveURL(/\/zh\/settings\/payments$/)
  await expect(records.getByRole('main')).toContainText('MarkGleam PRO')
  await records.goto('/en/')
  await expect(records.locator('.account-trigger')).toContainText(name)
  await page.locator('.account-trigger').click()
  await expect(dialog.getByRole('link', { name: 'Admin' })).toHaveCount(0)
  await expect(dialog.getByText(access.order.id)).toBeVisible()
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
        plan: { id: 'pro-lifetime', price: 1900, cnyPrice: 7900 },
        checkouts: [],
        salesPaused: true,
        sandbox: false,
        order: {
          id: 'existing',
          status: 'pending',
          paymentProvider: 'stripe',
          currency: 'USD',
          amount: 1500,
        },
        oauth: [],
        entitlement: 'free',
      },
    }),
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

test('微信桌面扫码保留本人原单，二维码失效不冒充付款成功', async ({ page }) => {
  const plan = { id: 'pro-lifetime', price: 1500, cnyPrice: 6900, credits: 0 }
  const order = {
    id: 'waiting',
    planId: plan.id,
    status: 'pending',
    paymentProvider: 'wechat',
    paymentMode: 'pc',
    currency: 'CNY',
    amount: 6900,
    cnyPrice: 6900,
    createdAt: 1,
  }
  let expiresAt = 0
  await page.route('**/api/access', (route) =>
    route.fulfill({
      json: {
        user: { id: 'u', name: 'Luna', email: 'luna@example.invalid' },
        order: { ...order, paymentExpiresAt: expiresAt },
        plan,
        checkouts: ['alipay', 'wechat', 'stripe'],
        salesPaused: false,
        sandbox: false,
        oauth: [],
        entitlement: 'free',
      },
    }),
  )
  await page.route('**/api/payments/wechat/session', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      orderId: 'waiting',
      mode: 'pc',
      locale: 'zh',
      expectedAmount: 6900,
    })
    expiresAt = Date.now() + 2500
    return route.fulfill({
      json: {
        qr:
          'data:image/svg+xml;base64,' +
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"/>').toString(
            'base64',
          ),
      },
    })
  })
  await page.goto('/pricing/')
  await expect(page.getByRole('button', { name: /支付宝/ })).toHaveCount(0)
  await page.getByRole('button', { name: '继续付款 ¥69' }).click()
  await expect(page.getByRole('dialog', { name: '微信扫码支付' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('二维码已过期')
  await expect(page.locator('.active-plan')).toHaveCount(0)
  await expect(page.locator('.payment-actions')).toContainText('waiting')
})

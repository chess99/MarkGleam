import { expect, test, type Page } from '@playwright/test'

const config = (enabled = true, providers = true) => ({
  promotion: { enabled, durationDays: 365 },
  prices: {
    annual: { amountCents: 5900, currency: 'CNY' },
    lifetime: { amountCents: 12900, currency: 'CNY' },
  },
  authProviders: { google: providers, github: providers },
})

const mockAccountApi = async (page: Page, options?: {
  promotion?: boolean
  providers?: boolean
  pro?: boolean
}) => {
  await page.route('**/api/config', (route) => route.fulfill({
    json: config(options?.promotion, options?.providers),
  }))
  await page.route('**/api/me', (route) => route.fulfill({
    json: options?.pro
      ? {
          user: { id: 'u1', name: 'Early User', email: 'early@example.com' },
          membership: {
            plan: 'pro', grantType: 'promotion', campaignId: 'early_access_v1',
            source: 'pricing', startsAt: Date.UTC(2026, 7, 12),
            expiresAt: Date.UTC(2027, 7, 12),
          },
        }
      : { user: null, membership: null },
  }))
}

test('pricing explains annual, lifetime, and sign-in claim without implying renewal', async ({ page }) => {
  await mockAccountApi(page)
  await page.goto('/pricing/')

  await expect(page.getByRole('heading', { name: '免费领取 1 年 PRO' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'PRO 永久版' })).toBeVisible()
  await expect(page.getByText('¥59/ 年')).toBeVisible()
  await expect(page.getByText('¥129')).toBeVisible()
  await expect(page.getByRole('button', { name: '即将开放' })).toBeDisabled()
  await expect(page.getByText('一次购买，永久使用本地核心功能')).toBeVisible()
  await expect(page.getByText(/不会自动续费/).first()).toBeVisible()

  await page.getByRole('button', { name: '登录并免费领取 1 年' }).click()
  const login = page.getByRole('dialog', { name: /登录并领取 1 年 PRO/ })
  await expect(login).toBeVisible()
  await expect(login.getByRole('button', { name: '使用 Google 继续' })).toBeEnabled()
  await expect(login.getByRole('button', { name: '使用 GitHub 继续' })).toBeEnabled()
})

test('active PRO controls clean export and shows an exact expiry date', async ({ page }) => {
  await mockAccountApi(page, { pro: true })
  await page.goto('/')

  const signature = page.getByTestId('export-surface').locator('[data-export-signature]')
  await expect(signature).toBeVisible()
  await page.getByRole('button', { name: '导出' }).first().click()
  await expect(page.getByText(/有效期至.*2027年8月12日/)).toBeVisible()
  await page.getByLabel('导出时去除品牌署名').check()
  await expect(signature).toHaveCount(0)
})

test('closed promotion disables claims while preserving transparent pricing', async ({ page }) => {
  await mockAccountApi(page, { promotion: false })
  await page.goto('/pricing/')

  await expect(page.getByRole('heading', { name: '本期免费领取已结束' })).toBeVisible()
  await expect(page.getByRole('button', { name: '本期免费领取已结束' })).toBeDisabled()
  await expect(page.getByText('¥59').first()).toBeVisible()
  await expect(page.getByText('¥129')).toBeVisible()
})

test('unconfigured OAuth providers are honest disabled states', async ({ page }) => {
  await mockAccountApi(page, { providers: false })
  await page.goto('/pricing/')
  await page.getByRole('button', { name: '登录并免费领取 1 年' }).click()

  const login = page.getByRole('dialog', { name: /登录并领取/ })
  await expect(login.getByRole('button', { name: '使用 Google 继续' })).toBeDisabled()
  await expect(login.getByRole('button', { name: '使用 GitHub 继续' })).toBeDisabled()
  await expect(login.getByText('登录服务尚未配置，请稍后再试。')).toBeVisible()
})

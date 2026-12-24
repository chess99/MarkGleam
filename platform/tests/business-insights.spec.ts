import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { enabled } from '../src/product'
import { ensureAdmin, fit } from './e2e'

test('后台订阅台账、积分分页和同期群按实际数据切换', async ({ page, browser, baseURL }) => {
  test.skip(!enabled('billing'))
  await ensureAdmin(page.request, baseURL, page.context())
  const buyer = await browser.newContext({ baseURL })
  let orderId: string
  try {
    const post = async (path: string, data: object) => {
      const res = await buyer.request.post('/api/' + path, {
        headers: { Origin: baseURL!, 'Idempotency-Key': randomUUID() },
        data,
      })
      expect(res.status(), path).toBe(200)
      return res.json()
    }
    await post('auth/register', {
      email: 'insight-' + randomUUID() + '@example.org',
      password: randomUUID(),
      name: 'Reporting sample',
    })
    const order = await post('actions/billing.checkout', { planId: 'studio-month' })
    orderId = order.orderId
    await post('actions/billing.pay', { orderId })
    await post('actions/billing.cancel', {})
  } finally {
    await buyer.close()
  }
  await page.goto('/admin?section=subscriptions')
  await expect(page.getByRole('heading', { name: 'Subscriptions', exact: true })).toBeVisible()
  await expect(page.getByText('Renewal stopped; access continues', { exact: true }).first()).toBeVisible()
  await page.getByRole('searchbox').fill('no-such-subscription')
  await expect(page.getByRole('button', { name: 'No matches. Clear filters' })).toBeVisible()
  await page.goto('/zh/admin?section=credits')
  await expect(page.getByRole('heading', { name: '积分流水', exact: true })).toBeVisible()
  await page.getByRole('searchbox').fill(orderId)
  await expect(page.getByText(orderId, { exact: true }).first()).toBeVisible()
  await expect(page.getByText('已入账', { exact: false }).first()).toBeVisible()
  await page.getByRole('searchbox').fill('no-such-credit')
  await expect(page.getByRole('button', { name: '暂无匹配记录，清除筛选' })).toBeVisible()
  await page.setViewportSize({ width: 375, height: 820 })
  await page.goto('/admin?section=cohorts')
  await expect(page.getByRole('heading', { name: 'Signup cohorts', exact: true })).toBeVisible()
  await expect(page.getByText('Denominator:', { exact: false })).toBeVisible()
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
  await page.getByLabel('End date (inclusive)').fill(today)
  await page.getByLabel('Start date').fill(today)
  await expect(page.getByText(today, { exact: true })).toBeVisible()
  await fit(page)
})

import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { enabled } from '../src/product'
import { ensureAdmin, fit } from './e2e'

test.skip(!enabled('billing'), '需要计费模块')
test('管理员邀请、本人领取、管理员收回：桌面中文及手机英文暗色', async ({ page, browser, baseURL }) => {
  await ensureAdmin(page.request, baseURL, page.context())
  const account = await browser.newContext({ baseURL })
  try {
    const other = await account.newPage()
    const email = 'rights-e2e@example.org'
    const res = await account.request.post('/api/auth/register', { headers: { origin: baseURL! },
      data: { name: '试用访客', email, password: randomUUID() } })
    expect(res.ok()).toBeTruthy()
    await page.goto('/zh/admin?section=users')
    await page.getByRole('searchbox').fill(email)
    await expect(page).toHaveURL(/\/zh\/admin\?[^#]*admin\.accounts\.q=/)
    await page.getByRole('button', { name: '试用访客' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('tab', { name: '权益', exact: true }).click()
    await dialog.getByRole('button', { name: '邀请试用' }).click()
    await dialog.getByRole('combobox', {name:'试用套餐'}).click()
    await page.getByRole('option',{name:/studio-month/}).click()
    await dialog.getByLabel('试用天数').fill('3')
    await dialog.getByRole('button', { name: '发送站内邀请' }).click()
    await expect(dialog.getByRole('button', { name: '撤销' })).toBeVisible()
    await fit(page)
    await other.goto('/zh/billing')
    await other.getByTitle('切换主题').click()
    await other.getByTitle('English').click()
    await other.setViewportSize({ width: 360, height: 780 })
    await other.getByRole('button', { name: 'Accept trial' }).click()
    await expect(other.getByRole('heading', { name: /Invited trial/ })).toBeVisible()
    await fit(other)
    await page.reload()
    await page.getByRole('searchbox').fill(email)
    await expect(page).toHaveURL(/\/zh\/admin\?[^#]*admin\.accounts\.q=/)
    await page.getByRole('button', { name: '试用访客' }).click()
    await dialog.getByRole('tab', { name: '权益', exact: true }).click()
    await dialog.getByRole('button', { name: '撤销' }).click()
    await page.getByRole('alertdialog').getByRole('button',{name:'确认',exact:true}).click()
    await expect(dialog.getByText('试用已撤销', { exact: true })).toBeVisible()
    await other.reload()
    await expect(other.getByText('Trial revoked', { exact: true })).toBeVisible()
    await expect(other.getByRole('heading', { name: /Invited trial/ })).toHaveCount(0)
    await fit(other)
  } finally { await account.close() }
})

test('未命名兑换批次先核对整批额度再签发', async ({ page, baseURL }) => {
  await ensureAdmin(page.request, baseURL, page.context())
  await page.goto('/zh/admin?section=codes')
  await page.getByRole('button', { name: '生成兑换码' }).click()
  const modal = page.getByRole('dialog')
  await modal.getByLabel('每次兑换积分').fill('7')
  await modal.getByLabel('生成数量').fill('3')
  await modal.getByLabel('每码可用次数').fill('2')
  await modal.getByRole('button', { name: '预览整批权益' }).click()
  await expect(modal).toContainText('42')
  await expect(modal).toContainText('每人整个批次限领一次')
  await modal.getByRole('button', { name: '确认生成' }).click()
  await expect(modal.locator('textarea')).toHaveValue(/^[A-Z0-9]{32}\n[A-Z0-9]{32}\n[A-Z0-9]{32}$/)
})

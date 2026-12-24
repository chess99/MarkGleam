import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'

const post = async (page: Page, path: string, body: object, status = 200) => {
  const origin = new URL(page.url()).origin
  const response = await page.request.post(origin + '/api/' + path, {
    headers: { Origin: origin, 'Idempotency-Key': randomUUID() },
    data: body,
  })
  expect(response.status(), path + ' ' + (response.ok() ? '' : await response.text())).toBe(status)
  return response.json()
}
const access = async (page: Page) => (await page.request.get('/api/access')).json()

async function signIn(page: Page, email: string) {
  await page.goto('/en/pricing/')
  const state = await access(page)
  expect(state.sandbox).toBe(true)
  await page.locator('.account-trigger').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type=email]').fill(email)
  await dialog.getByRole('button', { name: 'Email me a code' }).click()
  const preview = dialog.getByText(/Local sandbox code/)
  await expect(preview).toBeVisible()
  const code = (await preview.innerText()).match(/\d{6}/)![0]
  await dialog.locator('input[autocomplete="one-time-code"]').fill(code)
  await dialog.getByRole('button', { name: 'Verify & sign in' }).click()
  await expect(dialog).toBeHidden()
  const account = await access(page)
  expect(account.user.email).toBe(email)
  return account
}

test('同一数据库上的编辑器、账户、运营后台和履约', async ({ browser, page: admin, baseURL }) => {
  const owner = await signIn(admin, 'owner@example.org')
  expect(owner.operator).toBe(true)
  await admin.locator('.account-trigger').click()
  await admin.getByRole('link', { name: 'Administration' }).click()
  await expect(admin).toHaveURL(/\/admin/)
  await expect(admin.getByText('Overview', { exact: true }).first()).toBeVisible()
  await admin.screenshot({ animations: 'disabled', path: '.data/admin-overview.png' })
  await admin.goto('/zh/admin?section=catalog')
  await admin.getByRole('button', { name: '编辑', exact: true }).first().click()
  const edit = admin.getByRole('dialog')
  await edit.locator('[name=price]').fill('17.50')
  await edit.getByRole('button', { name: '保存套餐' }).click()
  await expect(edit).toBeHidden()
  await expect(admin.getByText('$17.50', { exact: true }).first()).toBeVisible()

  const buyer = await browser.newPage({ baseURL, viewport: { width: 375, height: 820 } })
  try {
    const account = await signIn(buyer, 'buyer@example.org')
    expect(account.operator).toBe(false)
    await expect(buyer.locator('.is-pro .pricing-price')).toContainText('$17.50')
    if (!process.env.MARKGLEAM_NODE_TEST) {
      const html = await (await buyer.request.get('/ja/pricing/')).text()
      expect(html).toContain('USD $17.5')
      expect(html).toContain('"price":"17.5"')
    }
    await post(buyer, 'actions/admin.accounts', {}, 403)
    await post(
      buyer,
      'actions/billing.checkout',
      { planId: 'pro-lifetime', expectedPrice: 1500 },
      409,
    )
    await buyer.getByRole('button', { name: /Simulate payment/ }).click()
    await expect(buyer.locator('.active-plan')).toContainText('PRO Lifetime is active')
    const order = (await access(buyer)).order
    expect(order).toMatchObject({
      amount: 1750,
      status: 'paid',
      planId: 'pro-lifetime',
      credits: 0,
    })
    await post(buyer, 'actions/billing.checkout', { planId: 'pro-lifetime' }, 409)
    await buyer.goto('/en/')
    await buyer.locator('.account-trigger').click()
    const dialog = buyer.getByRole('dialog')
    await expect(dialog).toContainText('PRO Lifetime')
    await expect(dialog.getByRole('link', { name: 'Administration' })).toHaveCount(0)
    expect(await buyer.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    )
    await buyer.screenshot({ animations: 'disabled', path: '.data/editor-account-mobile.png' })
    await dialog.getByRole('link', { name: 'Orders & codes' }).click()
    await expect(buyer.getByText('PRO · Lifetime')).toBeVisible()
    await expect(buyer.getByText(order.id, { exact: false }).first()).toBeVisible()
    await buyer.goto('/zh/support')
    await buyer.locator('input[name=subject]').fill('订单查询')
    await buyer.locator('textarea[name=body]').fill('请核对刚购买的永久版')
    await buyer.getByRole('button', { name: '提交工单' }).click()
    await expect(buyer.getByText('订单查询').first()).toBeVisible()
    await admin.goto('/zh/admin?section=tickets')
    await expect(admin.getByText('订单查询').first()).toBeVisible()
    await admin.goto('/zh/admin?section=orders')
    await expect(admin.getByRole('button', { name: 'pro-lifetime' }).first()).toBeVisible()
    await admin.getByRole('button', { name: 'pro-lifetime' }).first().click()
    await admin.getByRole('dialog').getByRole('button', { name: '退款', exact: true }).click()
    await admin.getByRole('alertdialog').getByRole('button', { name: '确认', exact: true }).click()
    await expect.poll(async () => (await access(buyer)).order.status).toBe('refunded')
    await buyer.goto('/en/pricing/')
    await expect(buyer.getByText('Last order refunded')).toBeVisible()
    const planId = 'pro-lifetime'
    await post(admin, 'actions/billing.gift', { userId: account.user.id, planId, memberDays: 3 })
    await buyer.reload()
    await expect(buyer.getByText(/Current PRO expires/)).toBeVisible()
    const gift = (await access(buyer)).membership
    const { code } = await post(admin, 'actions/redeem.create', {
      planId,
      limit: 1,
      days: 2,
      memberDays: 7,
    })
    await buyer.goto('/zh/billing')
    await buyer.getByRole('textbox', { name: '兑换码' }).fill(code)
    await buyer.getByRole('button', { name: '兑换', exact: true }).click()
    await expect
      .poll(async () => (await access(buyer)).membership.expiresAt)
      .toBe(gift.expiresAt + 7 * 86400000)
    await admin.goto('/zh/admin?section=users')
    await admin.getByRole('searchbox').fill('buyer@example.org')
    await expect(admin.getByRole('button', { name: 'buyer', exact: true })).toBeVisible()
    await expect(admin.getByText('限时会员', { exact: true })).toBeVisible()
    await admin.screenshot({ animations: 'disabled', path: '.data/admin-users.png' })
    await post(admin, 'actions/user.update', { id: account.user.id, disabled: true })
    expect((await access(buyer)).user).toBeNull()
    const fresh = await signIn(buyer, 'launch@example.org')
    expect(fresh.membership).toBeNull()
    await post(admin, 'actions/billing.promoCreate', {
      planId,
      code: 'DEMO20',
      basisPoints: 2000,
      startsAt: Date.now() - 60000,
      expiresAt: Date.now() + 3600000,
    })
    await buyer.getByText('Have a promo code?').click()
    await buyer.getByLabel('Promo code', { exact: true }).fill('DEMO20')
    await buyer.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(buyer.getByText(/Discounted price/)).toContainText('$14')
    await buyer.getByRole('button', { name: /Simulate payment/ }).click()
    await expect(buyer.locator('.active-plan')).toBeVisible()
    expect((await access(buyer)).order).toMatchObject({ status: 'paid', amount: 1400 })
    await buyer.goto('/ja/pricing/')
    await expect(buyer.locator('.active-plan')).toBeVisible()
    await post(buyer, 'auth/delete', { email: 'launch@example.org' })
    expect((await access(buyer)).user).toBeNull()
  } finally {
    await buyer.close()
  }
})

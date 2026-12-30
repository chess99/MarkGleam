import { expect, test, type Page } from '@playwright/test'
import { openWorker } from '../worker-runtime.mjs'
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

async function signIn(page: Page, email: string, ref?: string) {
  await page.goto('/en/pricing/' + (ref ? '?ref=' + encodeURIComponent(ref) : ''))
  await expect(page).toHaveURL(/\/en\/pricing\/$/)
  const state = await access(page)
  expect(state.sandbox).toBe(true)
  await page.locator('.account-trigger').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type=email]').fill(email)
  await dialog.getByRole('button', { name: 'Email me a code' }).click()
  const preview = dialog.getByRole('status').locator('code')
  await expect(preview).toBeVisible()
  const code = (await preview.innerText()).match(/\d{6}/)![0]
  await dialog.locator('input[autocomplete="one-time-code"]').fill(code)
  await dialog.getByRole('button', { name: 'Verify & sign in' }).click()
  await expect(dialog).toBeHidden()
  const account = await access(page)
  expect(account.user.email).toBe(email)
  return account
}

test('管理员给自己赠送买断会员默认永久有效，限时赠送需要另选天数', async ({ browser }) => {
  const worker = await openWorker({ port: 0, bindings: { TENON_SANDBOX: 'true' } })
  const baseURL = (await worker.ready).origin
  const admin = await browser.newPage({ baseURL })
  try {
    const owner = await signIn(admin, 'owner@example.org')
    await admin.goto('/zh/admin/users')
    await admin.getByRole('button', { name: '查看详情', exact: true }).click()
    const dialog = admin.getByRole('dialog')
    await dialog.getByRole('button', { name: '赠送会员' }).click()
    const duration = dialog.getByRole('combobox', { name: '赠送期限' })
    await expect(duration).toHaveText('永久有效')
    await expect(dialog.locator('[name=memberDays]')).toHaveCount(0)
    await duration.click()
    await admin.getByRole('option', { name: '指定天数' }).click()
    await dialog.locator('[name=memberDays]').fill('7')
    await dialog.getByRole('button', { name: '确认赠送' }).click()
    const confirm = admin.getByRole('alertdialog')
    await expect(confirm).toContainText('赠送 7 天会员')
    await confirm.getByRole('button', { name: '取消', exact: true }).click()
    expect((await access(admin)).entitlement).toBe('free')
    await admin.goto('/admin/users')
    await admin.setViewportSize({ width: 375, height: 812 })
    await admin.getByTitle('Toggle theme').click()
    await admin.getByRole('button', { name: 'Details', exact: true }).click()
    await dialog.getByRole('button', { name: 'Gift membership' }).click()
    await expect(dialog.getByRole('combobox', { name: 'Gift duration' })).toHaveText('Lifetime')
    await expect(dialog.locator('[name=memberDays]')).toHaveCount(0)
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await dialog.getByRole('button', { name: 'Confirm gift' }).click()
    await expect(confirm).toContainText('Grant lifetime access to owner@example.org?')
    const gift = admin.waitForRequest(request => request.url().endsWith('/actions/billing.gift'))
    await confirm.getByRole('button', { name: 'Confirm', exact: true }).click()
    expect((await gift).postDataJSON()).toEqual({
      userId: owner.user.id, planId: 'pro-lifetime', lifetime: true,
    })
    await expect(dialog.getByText('Lifetime', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Gift membership' })).toHaveCount(0)
    expect(await access(admin)).toMatchObject({
      entitlement: 'lifetime', order: null, membership: { source: 'gift', expiresAt: null },
    })
    await admin.goto('/zh/settings/billing')
    await expect(admin.getByText('永久有效，无需续费。')).toBeVisible()
    await expect(admin.getByText('赠送永久会员', { exact: true })).toBeVisible()
    await expect(admin.getByText(/有效期至/)).toHaveCount(0)
    await admin.goto('/ja/pricing/')
    await expect(admin.locator('.active-plan')).toContainText('PRO 買い切り版を利用中')
  } finally {
    await admin.close()
    await worker.dispose()
  }
})

test('同一数据库上的编辑器、账户、运营后台和履约', async ({ browser }) => {
  test.setTimeout(70000)
  // 每个浏览器独占数据库。管理员改价和退款不能影响其他编辑器用例。
  const worker = await openWorker({ port: 0, bindings: { TENON_SANDBOX: 'true' } })
  const baseURL = (await worker.ready).origin
  const admin = await browser.newPage({ baseURL })
  const buyer = await browser.newPage({ baseURL, viewport: { width: 375, height: 820 } })
  buyer.setDefaultTimeout(12000)
  try {
    admin.setDefaultTimeout(12000)
    const owner = await signIn(admin, 'owner@example.org')
    expect(owner.operator).toBe(true)
    expect((await admin.request.get('/settings/api-keys')).status()).toBe(200)
    for (const path of ['/settings/credits', '/zh/admin/credits', '/admin/subscriptions']) {
      expect((await admin.request.get(path)).status(), path).toBe(404)
    }
    expect((await admin.request.get('/zh/api-explorer')).status()).toBe(200)
    await admin.locator('.account-trigger').click()
    await admin.getByRole('link', { name: 'Admin', exact: true }).click()
    await expect(admin).toHaveURL(/\/admin/)
    await expect(admin.getByRole('link', { name: 'Users', exact: true }).first()).toBeVisible()
    await admin.getByTitle('简体中文').click()
    await admin.getByRole('link', { name: '商品', exact: true }).click()
    await expect(admin).toHaveURL(/\/zh\/admin\/catalog$/)
    await admin.getByRole('button', { name: '编辑', exact: true }).first().click()
    const edit = admin.getByRole('dialog')
    await edit.locator('[name=price]').fill('17.50')
    await edit.getByRole('button', { name: '保存套餐' }).click()
    await expect(edit).toBeHidden()
    await expect(admin.getByText('$17.50', { exact: true }).first()).toBeVisible()

    const workspace = () => post(admin, 'actions/workspace.read', {})
    const partner = await workspace()
    expect(partner.referralCode).toMatch(/^[0-9A-F]{16}$/)
    const account = await signIn(buyer, 'buyer@example.org', partner.referralCode)
    expect((await workspace()).affiliate.invited).toBe(1)
    expect(account.operator).toBe(false)
    for (const path of ['/settings/api-keys', '/zh/settings/api-keys', '/api-explorer', '/zh/api-explorer']) {
      expect((await buyer.request.get(path)).status(), path).toBe(404)
    }
    await post(buyer, 'actions/agent.create', { name: 'Orders', scopes: ['my.orders'] }, 403)
    await expect(buyer.locator('.is-pro .pricing-price')).toContainText('$17.50')
    {
      const html = await (await buyer.request.get('/ja/pricing/')).text()
      expect(html).toContain('<strong data-current-price="1750">$17.50</strong><span>USD</span>')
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
    expect((await workspace()).affiliate.available).toBe(350)
    const order = (await access(buyer)).order
    expect(order).toMatchObject({
      amount: 1750,
      status: 'paid',
      planId: 'pro-lifetime',
    })
    await post(buyer, 'actions/billing.checkout', { planId: 'pro-lifetime' }, 409)
    await buyer.goto('/en/')
    await buyer.locator('.account-trigger').click()
    const dialog = buyer.getByRole('dialog')
    await expect(dialog).toContainText('PRO Lifetime')
    await expect(dialog.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)
    expect(await buyer.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    )
    await dialog.getByRole('link', { name: 'Payment history' }).click()
    await expect(buyer.getByRole('main')).toContainText('MarkGleam PRO')
    await expect(buyer.getByText(order.id, { exact: false }).first()).toBeVisible()
    await expect(buyer.locator('aside a[href$="/settings/api-keys"]')).toHaveCount(0)
    await buyer.goto('/zh/settings/tickets')
    await expect(buyer.locator('input[name=subject]')).toBeVisible()
    await buyer.getByRole('button', { name: '账户导航' }).click()
    const navigation = buyer.getByRole('dialog').getByRole('navigation')
    await expect(navigation.getByRole('link', { name: '支持工单' })).toBeVisible()
    await expect(navigation.getByRole('link', { name: '访问令牌' })).toHaveCount(0)
    await buyer.keyboard.press('Escape')
    await buyer.locator('input[name=subject]').fill('订单查询')
    await buyer.locator('textarea[name=body]').fill('请核对刚购买的永久版')
    await buyer.getByRole('button', { name: '提交工单' }).click()
    await expect(buyer.getByText('订单查询').first()).toBeVisible()
    await admin.goto('/zh/admin/tickets')
    await expect(admin.getByText('订单查询').first()).toBeVisible()
    await admin.goto('/zh/admin/orders')
    await expect(admin.getByRole('button', { name: 'pro-lifetime' }).first()).toBeVisible()
    await admin.getByRole('button', { name: 'pro-lifetime' }).first().click()
    await admin.getByRole('dialog').getByRole('button', { name: '退款', exact: true }).click()
    await admin.getByRole('alertdialog').getByRole('button', { name: '确认', exact: true }).click()
    await expect.poll(async () => (await access(buyer)).order.status).toBe('refunded')
    expect((await workspace()).affiliate.available).toBe(0)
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
    await buyer.goto('/zh/settings/redeem')
    await buyer.locator('input[name=code]').fill(code)
    await buyer.getByRole('button', { name: '兑换', exact: true }).click()
    await expect
      .poll(async () => (await access(buyer)).membership.expiresAt)
      .toBe(gift.expiresAt + 7 * 86400000)
    await admin.goto('/zh/admin/users')
    await admin.getByRole('searchbox').fill('buyer@example.org')
    await expect(admin.getByRole('button', { name: 'buyer', exact: true })).toBeVisible()
    await expect(admin.getByText('限时会员', { exact: true })).toBeVisible()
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
    await buyer.goto('/settings/security')
    await buyer.locator('summary').filter({ hasText: 'Delete account' }).click()
    const remove = buyer.getByRole('button', { name: 'Delete account' })
    await expect(remove).toBeDisabled()
    await buyer.getByLabel('Confirm email').fill('other@example.org')
    await expect(remove).toBeDisabled()
    await buyer.getByLabel('Confirm email').fill('launch@example.org')
    await remove.click()
    await buyer.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
    expect((await access(buyer)).user).not.toBeNull()
    await remove.click()
    await buyer.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click()
    await expect(buyer).toHaveURL(/\/en\/$/)
    expect((await access(buyer)).user).toBeNull()
  } finally {
    await Promise.all([buyer.close(), admin.close()])
    await worker.dispose()
  }
})

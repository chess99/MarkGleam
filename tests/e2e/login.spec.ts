import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { openWorker } from '../worker-runtime.mjs'

test('邀请制首次登录在原页补码，Google 校验先于跳转，邮箱验证码可继续使用', async ({ browser }) => {
  const invite = randomUUID(),
    email = 'first@example.invalid'
  const worker = await openWorker({
    port: 0,
    bindings: {
      TENON_SANDBOX: 'true',
      TENON_REGISTRATION: 'invite',
      TENON_SALES_PAUSED: 'true',
      ADMIN_EMAIL: email,
      TENON_BOOTSTRAP_INVITE: invite,
    },
  })
  const baseURL = (await worker.ready).origin
  const page = await browser.newPage({ baseURL, viewport: { width: 375, height: 812 } })
  try {
    // 只替换 Google 跳转。邀请码校验、HttpOnly Cookie、验证码与会话都用本地 Worker。
    await page.route('**/api/access', async (route) => {
      const response = await route.fetch()
      const state = await response.json()
      expect(state.registration).toBe('invite')
      await route.fulfill({ response, json: { ...state, oauth: ['google', 'github'] } })
    })
    let jumps = 0
    await page.route('**/api/auth/oauth/google?*', async (route) => {
      jumps++
      const req = route.request()
      expect(new URL(req.url()).searchParams.get('callbackUrl')).toBe('/en/')
      expect(req.url()).not.toContain(invite)
      // WebKit 在请求拦截器中会隐藏 Cookie 请求头，直接检查浏览器对目标地址的 Cookie。
      const cookies = await page.context().cookies(req.url())
      expect(
        cookies.some(
          (c) => c.name.endsWith('tenon_enrollment') && c.httpOnly && c.value === invite,
        ),
      ).toBe(true)
      // 这里只模拟提供方返回浏览器。真实的 302 及 Google 回调由 tests/worker.mjs 验证。
      await route.fulfill({
        contentType: 'text/html',
        body: '<meta http-equiv="refresh" content="0; url=/en/?authError=cancelled">',
      })
    })
    await page.goto('/en/?authError=invitation_required')
    const modal = page.getByRole('dialog')
    const field = modal.getByLabel('Invitation code for new accounts')
    await expect(modal.getByRole('alert')).toContainText('valid invitation')
    await expect(field).toBeVisible()
    await expect(page).toHaveURL(baseURL + '/en/')
    await expect(modal.getByText(/Already have an account/)).toBeVisible()
    await field.fill(randomUUID())
    await modal.getByRole('button', { name: /Google/ }).click()
    await expect(modal.getByRole('alert')).toContainText('invalid')
    expect(jumps).toBe(0)
    await field.fill(invite)
    await modal.getByRole('button', { name: /Google/ }).click()
    await expect(modal.getByRole('alert')).toContainText('cancelled')
    expect(jumps).toBe(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(
      invite,
    )
    expect(await page.evaluate(() => document.cookie)).not.toContain(invite)

    await page.context().clearCookies()
    await modal.getByLabel('Email address').fill(email)
    await modal.getByRole('button', { name: 'Email me a code' }).click()
    const code = await modal.getByRole('status').locator('code').innerText()
    await modal.getByLabel(/6-digit/).fill(code)
    await modal.getByRole('button', { name: 'Verify & sign in' }).click()
    await expect(modal.getByRole('alert')).toContainText('valid invitation')
    await expect(modal.getByLabel(/6-digit/)).toHaveValue(code)
    await field.fill(invite)
    await modal.getByRole('button', { name: 'Verify & sign in' }).click()
    await expect(modal).toBeHidden()
    await expect(page.locator('.account-trigger')).toHaveText('first')
    await page.reload()
    await expect(page.locator('.account-trigger')).toHaveText('first')
    const state = await (await page.request.get('/api/access')).json()
    expect(state.operator).toBe(true)
    expect(state.checkouts).toEqual([])
  } finally {
    await page.close()
    await worker.dispose()
  }
})

test('开放注册不要求邀请码，验证成功但会话丢失时不显示已登录', async ({ page }) => {
  await page.goto('/en/')
  await page.locator('.account-trigger').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel(/Invitation code/)).toHaveCount(0)
  await page.route('**/api/auth/otp/verify', (route) =>
    route.fulfill({ json: { ok: true, user: { id: 'missing-cookie' } } }),
  )
  await dialog.getByLabel('Email address').fill(randomUUID() + '@example.invalid')
  await dialog.getByRole('button', { name: 'Email me a code' }).click()
  await dialog
    .getByLabel(/6-digit/)
    .fill(await dialog.getByRole('status').locator('code').innerText())
  await dialog.getByRole('button', { name: 'Verify & sign in' }).click()
  await expect(dialog.getByRole('alert')).toContainText('confirm your session')
  await expect(page.locator('.account-trigger')).toHaveText('Sign in')
  await page.keyboard.press('Escape')
  await page.goto('/ja/?authError=email_unverified')
  await expect(dialog.getByRole('alert')).toContainText('メールアドレス')
  await expect(page).toHaveURL(/\/ja\/$/)
  await page.goto('/?authError=oauth')
  await expect(dialog.getByRole('alert')).toContainText('第三方登录未完成')
})

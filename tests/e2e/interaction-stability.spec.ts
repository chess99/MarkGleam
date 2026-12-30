import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { openWorker } from '../worker-runtime.mjs'

test('用户详情首次切换权益和订单时保持页面和弹窗位置', async ({ browser }) => {
  const worker = await openWorker({ port: 0, bindings: { TENON_SANDBOX: 'true' } })
  const baseURL = (await worker.ready).origin
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 950 } })
  try {
    const signup = await page.request.post('/api/auth/register', {
      headers: { Origin: baseURL },
      data: { name: '测试管理员', email: 'ui-admin@example.org', password: randomUUID() },
    })
    expect(signup.ok()).toBe(true)
    await page.goto('/zh/admin/users')
    const open = page.getByRole('button', { name: '查看详情' }).first()
    await open.click()
    const dialog = page.getByRole('dialog')
    const tabs = dialog.getByRole('tablist')
    await expect(dialog.locator('.records[aria-busy=false]')).toBeVisible()
    const box = await dialog.boundingBox()
    const bar = await tabs.boundingBox()
    expect(bar).toBeTruthy()

    // 同时挂起首次下载和数据请求，在真正的等待阶段检测外层页面是否被隐藏。
    for (const name of ['权益', '订单']) {
      let release!: () => void
      const hold = new Promise<void>((resolve) => { release = resolve })
      const resources = /\/(?:assets\/[^/]+\.js|api\/actions\/billing\.(?:rights|orders))$/
      await page.route(resources, async route => {
        await hold
        await route.continue()
      })
      try {
        const tab = dialog.getByRole('tab', { name, exact: true })
        await tab.click()
        await expect(tab).toHaveAttribute('aria-selected', 'true')
        await expect(dialog.getByRole('tabpanel').getByRole('status', { name: 'Loading' })).toBeVisible()
        await expect(page.locator('main')).toBeVisible()
        expect(await tabs.boundingBox()).toEqual(bar)
        expect(await dialog.boundingBox()).toEqual(box)
      } finally {
        release()
      }
      await expect(dialog.locator('.records[aria-busy=false]')).toBeVisible()
      await page.unroute(resources)
      expect(await tabs.boundingBox()).toEqual(bar)
      expect(await dialog.boundingBox()).toEqual(box)
      if (name === '权益') {
        await dialog.getByRole('button', { name: '邀请试用' }).click()
        await dialog.locator('.pager').scrollIntoViewIfNeeded()
        expect(await tabs.boundingBox()).toEqual(bar)
      }
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  } finally {
    await page.close()
    await worker.dispose()
  }
})

test('登录弹窗发送验证码后保留邮箱位置和键盘焦点', async ({ page }) => {
  await page.goto('/en/pricing/')
  const login = page.locator('.account-trigger')
  await expect(login).toBeEnabled()
  await login.focus()
  await login.press('Enter')
  const dialog = page.getByRole('dialog')
  const email = dialog.getByLabel('Email address')
  await email.fill(randomUUID() + '@example.invalid')
  await dialog.evaluate(async (node) => {
    await Promise.all(node.getAnimations().map((animation) => animation.finished))
  })
  const before = await email.boundingBox()
  await dialog.getByRole('button', { name: 'Email me a code' }).click()
  await expect(dialog.getByLabel(/6-digit/)).toBeFocused()
  expect(await email.boundingBox()).toEqual(before)
  await page.keyboard.press('Escape')
  await expect(login).toBeFocused()
})

test('等待账号时导出按钮保留键盘顺序，确认账号前不会开始导出', async ({ page }) => {
  let release!: () => void
  const hold = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/access', async (route) => {
    await hold
    await route.continue()
  })
  const action = page.locator('.export-now')
  try {
    await page.goto('/')
    const openExport = page.locator('.top-export')
    await expect(openExport).toBeEnabled()
    await openExport.press('Enter')
    await page.getByRole('dialog').getByRole('button', { name: '关闭' }).press('Shift+Tab')
    await expect(action).toBeFocused()
    await expect(action).toBeDisabled()
    await action.press('Enter')
    await expect(action).not.toHaveClass(/is-cancel/)
  } finally {
    release()
  }
  await expect(action).toBeEnabled()
  await expect(action).toBeFocused()
})

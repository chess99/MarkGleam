import { expect, test } from '@playwright/test'
import { enabled } from '../src/product'
import { ensureAdmin, fit } from './e2e'

test('管理导航、表格和筛选：桌面键盘及小屏', async ({ page, baseURL }) => {
  await ensureAdmin(page.request,baseURL,page.context())
  await page.goto('/admin')
  const nav=page.getByRole('navigation',{name:'Admin navigation'})
  await expect(nav).toBeVisible()
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible()
  await nav.getByRole('button',{name:'Users',exact:true}).click()
  await expect(page.getByRole('table')).toBeVisible()
  await fit(page)

  await page.setViewportSize({width:360,height:800})
  const menu=page.getByRole('button',{name:'Open admin menu'})
  await menu.focus()
  await page.keyboard.press('Enter')
  const dialog=page.getByRole('dialog',{name:'Admin',exact:true})
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  await menu.click()
  const target=enabled('billing')?'Orders':'Roles'
  await dialog.getByRole('button',{name:target,exact:true}).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('heading',{name:target,exact:true}).first()).toBeVisible()
  if (enabled('billing')) {
    const status=page.getByRole('combobox',{name:'Filter status'})
    await status.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('option',{name:'paid',exact:true}).click()
    await expect(status).toContainText('paid')
  }
  await fit(page)
})

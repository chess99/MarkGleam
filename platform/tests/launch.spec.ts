import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { product, enabled } from '../src/product'
import { ensureAdmin, fit } from './e2e'

test('品牌首页：区块、双语明暗主题、手机注册并继续原旅程', async ({ page, request, baseURL }) => {
  test.skip(product.home !== '/welcome', '适用于品牌首页预设')
  test.setTimeout(90000)
  await ensureAdmin(request, baseURL)
  const directory = product.preset === 'directory' && enabled('showcase')
  await page.goto('/zh/')
  await expect(page.locator('main h1')).toBeVisible()
  await expect(page.locator('main [data-slot=kicker]').first()).toContainText(product.brand)
  const blocks = product.blocks ?? ['story', 'workflow', 'faq']
  const classes = await page.locator('main > section').evaluateAll(nodes => nodes.map(e => e.getAttribute('data-block')))
  expect(classes).toEqual(['hero','features','proof', ...(enabled('billing')?['pricing']:[]), ...blocks,'cta'])
  await fit(page)
  await page.getByRole('link', { name: 'EN', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.getByTitle('Toggle theme').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.setViewportSize({ width: 375, height: 812 })
  await fit(page)
  if (blocks.includes('faq')) {
    await page.locator('main summary').first().click()
    await expect(page.locator('main details').first()).toHaveAttribute('open', '')
  }
  if (directory || enabled('billing')) {
    await page.getByRole('link', { name: directory ? 'Browse the directory' : 'See pricing' }).click()
    await expect(page.locator('h1').first()).toHaveText(directory ? 'Explore' : 'Pricing')
    await fit(page)
    await page.goto('/')
  }
  await page.getByRole('button', { name: directory ? 'Submit my project' : 'Create a free account' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Atlas reader')
  await page.getByLabel('Email', { exact: true }).fill('journey-' + randomUUID() + '@example.org')
  await page.getByLabel('Password', { exact: true }).fill(randomUUID())
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expect(page).toHaveURL(new RegExp((directory ? '/showcase' : enabled('billing') ? '/pricing' : '/settings') + '$'))
  if (directory) {
    await page.getByRole('button', { name: 'Submit a project' }).click()
    await expect(page.getByRole('dialog')).toContainText('Submit and pay')
  } else if (enabled('billing')) {
    await page.getByRole('button', { name: 'Buy credits' }).first().click()
    await expect(page.getByRole('dialog')).toContainText('Sandbox payment')
  }
  await fit(page)
})

test('marketing page includes navigable proof, pricing and localized answers without fabricated endorsements', async ({page})=>{
  for(const [route,language] of [['/welcome','en'],['/zh/welcome','zh-CN']]){
    await page.goto(route)
    await expect(page.locator('html')).toHaveAttribute('lang',language)
    await expect(page.locator('[data-block=proof] a')).toHaveCount(2)
    await expect(page.locator('[data-block=pricing]')).toHaveCount(enabled('billing')?1:0)
    if(enabled('billing')){
      const html=await (await page.request.get(route)).text()
      // Anonymous SSR, before the client refreshes its wallet/catalog.
      expect(html.split('data-block="pricing"')[1].split('</section>')[0]).toContain('<article')
    }
    await expect(page.getByRole('contentinfo')).toBeVisible()
    await expect(page.locator('[data-block=cta] a')).toBeVisible()
    if((product.blocks??['faq']).includes('faq')){
      const answers=page.locator('[data-block=faq] details');expect(await answers.count()).toBeGreaterThan(1)
      await answers.last().locator('summary').press('Enter')
      await expect(answers.last()).toHaveAttribute('open','')
    }
    await fit(page)
  }
})

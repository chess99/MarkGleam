import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import { ensureAdmin, fit } from './e2e'

async function stateAs(page: Page, patch: (state: any) => object) {
  await page.route('**/api/state**', async (route) => {
    const response = await route.fetch()
    const state = await response.json()
    await route.fulfill({ response, json: patch(state) })
  })
}

test('邀请先通过服务端检查，再加载可取消的一键登录；旧账户保留普通 OAuth', async ({ page }) => {
  const wanted = 'fixture-invitation-12345'
  const routeOrder: string[] = []
  const sdk = 'https://accounts.google.com/gsi/client'
  await stateAs(page, (s) => ({
    ...s,
    sandbox: false,
    registration: 'invite',
    oauth: ['google', 'github'],
    googleOneTapClient: 'mock.apps.googleusercontent.com',
  }))
  await page.route('https://**/*', async (route) => {
    if (route.request().url() !== sdk) return route.abort('blockedbyclient')
    routeOrder.push('sdk')
    return route.fulfill({
      contentType: 'application/javascript',
      body: `
      window.google={accounts:{id:{
        initialize(v){if(v.nonce!=='mock-single-use'||v.auto_select!==false)throw Error('bad init');this.callback=v.callback},
        prompt(){window.provideTestCredential=()=>this.callback({credential:'local-id-token'})},
        cancel(){}
      }}};`,
    })
  })
  await page.route('**/api/auth/invitation', async (route) => {
    const { invite } = route.request().postDataJSON()
    routeOrder.push(invite === wanted ? 'valid' : 'invalid')
    await route.fulfill({
      status: invite === wanted ? 200 : 403,
      json: invite === wanted ? { ok: true } : { error: 'invalid invitation' },
    })
  })
  await page.route('**/api/auth/one-tap/challenge', async (route) => {
    routeOrder.push('challenge')
    await route.fulfill({ json: { nonce: 'mock-single-use' } })
  })
  await page.route('**/api/auth/one-tap', async (route) => {
    routeOrder.push('token')
    expect(route.request().postDataJSON()).toEqual({ idToken: 'local-id-token' })
    await route.fulfill({ json: { ok: true } })
  })
  await page.goto('/zh/register')
  const invite = page.getByLabel('邀请码', { exact: false })
  const tap = page.getByRole('button', { name: 'Google 一键登录' })
  await expect(invite).toBeVisible()
  await expect(tap).toBeDisabled()
  await invite.fill('mistyped')
  await tap.click()
  await expect(page.getByRole('alert').filter({ hasText: '邀请码无效' })).toBeVisible()
  expect(routeOrder).toEqual(['invalid'])
  await invite.fill(wanted)
  await tap.click()
  await expect(page.getByText('请在 Google 窗口中继续。', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.evaluate(() => (window as Window & { provideTestCredential: () => void }).provideTestCredential())
  await expect(tap).toBeEnabled()
  expect(routeOrder).toEqual(['invalid', 'valid', 'challenge', 'sdk'])
  await tap.click()
  await expect(page.getByText('请在 Google 窗口中继续。', { exact: true })).toBeVisible()
  await page.evaluate(() => (window as Window & { provideTestCredential: () => void }).provideTestCredential())
  await page.waitForURL('**/zh/')
  expect(routeOrder).toEqual(['invalid', 'valid', 'challenge', 'sdk', 'valid', 'challenge', 'token'])
  expect(page.url()).not.toContain(wanted)
  await page.goto('/login')
  await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute(
    'href',
    '/api/auth/oauth/google',
  )
  await expect(page.getByRole('textbox', { name: 'Invitation code' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Google One Tap' })).toHaveCount(0)
})

test('邀请台只在签发时显示明文，改密先核对重复值并传管理员当前密码', async ({ page, baseURL, browser }) => {
  await ensureAdmin(page.request, baseURL, page.context())
  const buyer = await browser.newContext({ baseURL })
  const email = 'ui-auth-' + randomUUID() + '@example.org'
  let userId: string
  try {
    const result = await buyer.request.post('/api/auth/register', {
      headers: { Origin: baseURL! },
      data: { email, password: randomUUID(), name: 'Reset sample' },
    })
    expect(result.ok()).toBeTruthy()
    userId = (await result.json()).user.id
  } finally {
    await buyer.close()
  }
  await stateAs(page, (s) => ({ ...s, admin: { ...s.admin, auth: { invitations: true, resetPassword: true } } }))
  let row: { id: string; createdAt:number; expiresAt:number; revokedAt?:number; disabledAt?:number; maxUses:number; usedCount:number } | undefined
  let calls = 0
  await page.route('**/api/admin/invitations', (r) =>
    r.fulfill({ json: { items: row ? [row] : [], total: row ? 1 : 0 } }),
  )
  await page.route('**/api/auth/admin/invitations', async (r) => {
    expect(r.request().postDataJSON()).toEqual({ days:7, count:1, maxUses:3 })
    row = { id: 'invitation-1', createdAt: Date.now(), expiresAt:Date.now()+100000,maxUses:3,usedCount:1 }
    await r.fulfill({json:{items:[{...row,invite:'fake-ui-code'}]}})
  })
  await page.route('**/api/auth/admin/invitations/state', async r => {
    const {id,enabled}=r.request().postDataJSON()
    expect(id).toBe(row!.id)
    row!.disabledAt=enabled?undefined:Date.now()
    await r.fulfill({json:{ok:true}})
  })
  await page.route('**/api/auth/admin/invitations/revoke', async (r) => {
    expect(r.request().postDataJSON()).toEqual({ id: row!.id })
    row!.revokedAt = Date.now()
    await r.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/auth/admin/password', async (r) => {
    calls++
    expect(r.request().postDataJSON()).toEqual({
      userId,
      password: 'Operator-current-local-test',
      newPassword: 'Replacement-password-test',
    })
    await r.fulfill({ json: { ok: true } })
  })
  await page.setViewportSize({ width: 390, height: 850 })
  await page.goto('/zh/admin?section=invitations')
  await page.getByLabel('每个码的名额').fill('3')
  await page.getByRole('button', { name: '签发邀请码' }).click()
  await expect(page.getByText('fake-ui-code', { exact: true })).toBeVisible()
  await fit(page)
  await page.reload()
  await expect(page.getByText('invitation-1', { exact: true })).toBeVisible()
  await expect(page.getByText('fake-ui-code', { exact: true })).toHaveCount(0)
  await expect(page.getByText('1 / 3',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'暂停使用'}).click()
  await expect(page.getByText('已暂停',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'恢复启用'}).click()
  await expect(page.getByText('可使用',{exact:true})).toBeVisible()
  await page.getByRole('button', { name: '撤销邀请码' }).click()
  await page.getByRole('button', { name: '确认撤销' }).click()
  await expect(page.getByText('已撤销', { exact: true })).toBeVisible()
  await page.goto('/admin?section=users')
  await page.getByRole('searchbox').fill(email)
  await page.getByRole('button', { name: 'Reset sample' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Reset account password' }).click()
  await dialog.getByLabel('Your administrator password').fill('Operator-current-local-test')
  await dialog.getByLabel('New password for this account').fill('Replacement-password-test')
  const confirm = dialog.getByLabel('Confirm new password')
  await confirm.fill('Incorrect-confirm-password')
  const submit = dialog.getByRole('button', { name: 'Verify and reset password' })
  await submit.click()
  await expect(dialog.getByText('The new passwords do not match.')).toBeVisible()
  expect(calls).toBe(0)
  await confirm.fill('Replacement-password-test')
  await submit.click()
  await expect(dialog.getByRole('status').filter({hasText:'Password changed.'})).toBeVisible()
  expect(calls).toBe(1)
})

test('管理员可显式开启 Google 一键登录，不回显身份服务设置', async ({ page, baseURL }) => {
  await ensureAdmin(page.request, baseURL, page.context())
  let updated = false
  await stateAs(page, (s) => ({
    ...s,
    sandbox: false,
    admin: {
      ...s.admin,
      settings: {
        fields: [
          {
            id: 'GOOGLE_ONE_TAP',
            label: 'Google One Tap',
            service: 'Google',
            source: updated ? 'database' : 'unset',
            configured: updated,
          },
          {
            id: 'GOOGLE_CLIENT_SECRET',
            label: 'Client secret',
            service: 'Google',
            source: 'environment',
            configured: true,
          },
        ],
      },
    },
  }))
  let checkedDraft = false
  await page.route('**/api/admin/settings/test', async route=>{
    expect(route.request().postDataJSON()).toEqual({id:'GOOGLE_ONE_TAP',password:'Operator-current-local-test',value:'true'})
    checkedDraft=true
    await route.fulfill({json:{ok:true,evidence:'configuration'}})
  })
  await page.route('**/api/admin/settings', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      id: 'GOOGLE_ONE_TAP',
      password: 'Operator-current-local-test',
      value: 'true',
    })
    updated = true
    await route.fulfill({ json: { ok: true } })
  })
  await page.goto('/admin?section=settings')
  await expect(page.getByText('/api/identity/callback/google', { exact: true })).toBeVisible()
  await expect(page.getByText('Read only', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Set', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Google One Tap' }).click()
  await page.getByRole('option', { name: 'On', exact: true }).click()
  await dialog.getByLabel('Account password', { exact: true }).fill('Operator-current-local-test')
  await dialog.getByRole('button',{name:'Test draft without saving'}).click()
  await expect(dialog.getByRole('status').filter({hasText:'Draft format checked locally.'})).toBeVisible()
  expect(checkedDraft).toBe(true); expect(updated).toBe(false)
  await dialog.getByRole('button', { name: 'Verify and save' }).click()
  await expect(page.getByText('Setting updated', { exact: true })).toBeVisible()
  expect(updated).toBe(true)
})

test('账户概览可进入设置；OAuth-only 不显示当前密码，初始密码转到邮箱找回',async({page,baseURL})=>{
  await ensureAdmin(page.request,baseURL,page.context())
  await page.goto('/account')
  await expect(page.getByRole('heading',{name:'Account overview',exact:true})).toBeVisible()
  await page.getByRole('link',{name:'Manage profile and sign-in methods'}).click()
  await expect(page.getByLabel('Current password')).toBeVisible()
  await stateAs(page,s=>({...s,account:{hasPassword:false,providers:['google']}}))
  await page.goto('/zh/settings')
  await expect(page.getByRole('heading',{name:'已绑定的登录方式'})).toBeVisible()
  await expect(page.getByRole('listitem').filter({hasText:'Google'})).toHaveCount(1)
  await expect(page.getByLabel('当前密码')).toHaveCount(0)
  await page.getByRole('link',{name:'通过邮箱设置初始密码'}).click()
  await expect(page).toHaveURL(/\/zh\/forgot$/)
  await expect(page.getByRole('heading',{name:'找回密码'})).toBeVisible()
  await fit(page)
})

test('认证表单在脚本加载前使用 POST 且不能提交，登录目标不携带凭证', async ({browser,baseURL})=>{
  const noJS=await browser.newContext({baseURL,javaScriptEnabled:false})
  try {
    const p=await noJS.newPage()
    for(const path of ['/login','/zh/register','/reset?token=fixture','/zh/forgot']) {
      await p.goto(path)
      const form=p.locator('main form')
      await expect(form).toHaveAttribute('method','post')
      await expect(form.locator('button[type=submit]')).toBeDisabled()
    }
  } finally {await noJS.close()}
})

test('密码、One Tap、OAuth 共享本地返回位置，切换语言和注册方式仍保留目标',async({page})=>{
  await stateAs(page,s=>({...s,sandbox:false,oauth:['google','github'],googleOneTapClient:'client.example.invalid'}))
  await page.route('https://accounts.google.com/gsi/client',route=>route.fulfill({
    contentType:'application/javascript',
    body:`window.google={accounts:{id:{initialize(o){this.reply=o.callback},prompt(){this.reply({credential:'test-token'})},cancel(){}}}}`,
  }))
  await page.route('**/api/auth/one-tap/challenge',route=>route.fulfill({json:{nonce:'dummy'}}))
  await page.route('**/api/auth/one-tap',route=>route.fulfill({json:{ok:true}}))
  await page.goto('/zh/login?callbackUrl='+encodeURIComponent('/zh/docs?token=secret'))
  await expect(page.getByRole('link',{name:'用 Google 登录'})).toHaveAttribute('href','/api/auth/oauth/google?lang=zh&callbackUrl=%2Fdocs')
  await page.getByRole('link',{name:'没有账户？免费注册'}).click()
  await expect(page.getByRole('link',{name:'用 GitHub 注册'})).toHaveAttribute('href','/api/auth/oauth/github?lang=zh&callbackUrl=%2Fdocs')
  await page.locator('a[hreflang=en]').first().click()
  await expect(page.getByRole('link',{name:'Continue with Google'})).toHaveAttribute('href','/api/auth/oauth/google?callbackUrl=%2Fdocs')
  await page.getByRole('button',{name:'Google One Tap'}).click()
  await expect(page).toHaveURL(/\/docs$/)
  await page.goto('/zh/login?callbackUrl='+encodeURIComponent('//outside.invalid'))
  await expect(page.getByRole('link',{name:'用 Google 登录'})).toHaveAttribute('href','/api/auth/oauth/google?lang=zh')
})

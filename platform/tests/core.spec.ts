import {test,expect} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {enabled} from '../src/product'
import {fit,ensureAdmin,adminPassword} from './e2e'

test.beforeAll(async({request,baseURL})=>ensureAdmin(request,baseURL))

test('普通用户注册、重新登录、公共页面和移动端偏好设置',async({page,baseURL})=>{
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const email='account@example.org',password=randomUUID()
  for(const path of ['/register','/login']){
    await page.goto('/zh'+path)
    if(path==='/register')await page.locator('input[name="name"]').fill('普通用户')
    await page.locator('input[type="email"]').fill(email)
    await page.locator('input[type="password"]').first().fill(password)
    await page.locator('form button[type="submit"]').click()
    await expect(page).toHaveURL('/zh/')
    await expect(page.locator('a.inbox')).toBeVisible()
    if(path==='/register'){
      expect((await page.request.post('/api/auth/logout',{headers:{Origin:baseURL!},data:{}})).ok()).toBeTruthy()
    }
  }
  await page.setViewportSize({width:375,height:810})
  for(const path of ['/docs','/help','/terms','/privacy','/changelog','/inbox','/settings']){
    await page.goto('/zh'+path)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
  await expect(page.getByText(email,{exact:true})).toBeVisible()
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await expect(page.getByRole('heading',{name:'Account',exact:true})).toBeVisible()
  await fit(page)
  await page.getByTitle('简体中文').click()
  await page.getByTitle('切换主题').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme','light')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang','zh-CN')
  await expect(page.locator('html')).toHaveAttribute('data-theme','light')
  expect(errors).toEqual([])
})

test('管理员检索用户、分组授权并核对成员权限',async({page,request,baseURL})=>{
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const headers={Origin:baseURL!}
  const email='roster@example.org'
  const signup=await request.post('/api/auth/register',{headers,data:{email,name:'分页成员',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const post=(op:string,data:object)=>page.request.post('/api/actions/'+op,{
    headers:{...headers,'Idempotency-Key':randomUUID()},data})
  expect((await page.request.post('/api/auth/login',{headers,
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  const scopes=enabled('support')?['ticket.list']:['admin.users']
  expect((await post('role.save',{name:'审阅组',scopes})).ok()).toBeTruthy()
  await page.goto('/zh/admin?section=users')
  await page.getByRole('searchbox').fill(email)
  await page.getByRole('button',{name:'分页成员'}).click()
  const modal=page.getByRole('dialog')
  await expect(modal).toContainText(email)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button',{name:'分页成员'})).toBeFocused()
  await page.goto('/zh/admin?section=roles')
  await page.getByRole('button',{name:'新建权限组'}).click()
  const roleScopes=(await (await page.request.get('/api/state')).json()).permissions
  expect((await modal.locator('input[name=scope]').evaluateAll(nodes=>nodes.map(n=>(n as HTMLInputElement).value))).sort())
    .toEqual(roleScopes.sort())
  await expect(modal.locator('input[value="site.health"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button',{name:/成员 · 0/}).click()
  await modal.getByRole('searchbox').fill(email)
  await expect(modal.locator('.list .row')).toHaveCount(1)
  await modal.getByRole('button',{name:'添加成员'}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'确认',exact:true}).click()
  await expect(modal.getByRole('button',{name:'移除成员'})).toBeVisible()
  expect((await (await request.get('/api/state')).json()).permissions).toEqual(scopes)
  await page.keyboard.press('Escape')
  await page.setViewportSize({width:360,height:780})
  for(const tab of ['users','roles']){
    await page.goto('/zh/admin?section='+tab)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
  expect(errors).toEqual([])
})

test('管理员服务状态按需加载，不进入普通首屏，支持中英界面', async ({page,baseURL})=>{
  expect((await page.request.post('/api/auth/login',{headers:{Origin:baseURL!},
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  let inventoryRequests=0
  page.on('request',request=>{if(new URL(request.url()).pathname==='/api/admin/services')inventoryRequests++})
  await page.goto('/admin')
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible()
  expect(inventoryRequests).toBe(0)
  for(const [prefix,language,find,mail] of [
    ['', 'en', 'Find a service', 'Account email unavailable or local preview only'],
    ['/zh', 'zh', '搜索服务', '账户邮件不可用或仅本地预览'],
  ]){
    const response=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/admin/services')
    await page.goto(prefix+'/admin?section=services')
    expect((await response).ok(), language).toBeTruthy()
    await page.getByRole('searchbox',{name:find}).fill('Resend')
    await expect(page.getByText(mail,{exact:true})).toBeVisible()
  }
  expect(inventoryRequests).toBe(2)
})

test('account mail guidance follows capability in Chinese and English', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 810 })
  await page.goto('/zh/forgot')
  await expect(page.getByText('沙盒仅提供本地链接，不会发送邮件。')).toBeVisible()
  const headers = { Origin: baseURL! }
  const result = await page.request.post('/api/auth/register', {
    headers, data: { email: 'mail-guidance@example.org', name: 'Mail guidance', password: randomUUID() },
  })
  expect(result.ok()).toBeTruthy()
  await page.goto('/zh/settings')
  await expect(page.getByRole('button', { name: '生成本地验证链接' })).toBeVisible()
  await page.route('**/api/state?*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), accountMail: 'unavailable' } })
  })
  await page.reload()
  await expect(page.getByText(/本站暂未启用账户邮件/)).toBeVisible()
  await expect(page.getByRole('button', { name: '生成本地验证链接' })).toHaveCount(0)
  await page.getByTitle('English').click()
  await expect(page.getByText(/Account email is unavailable/)).toBeVisible()
  await fit(page)
  expect((await page.request.post('/api/auth/logout', { headers, data: {} })).ok()).toBeTruthy()
  await page.goto('/login')
  await expect(page.getByText(/Account email is unavailable/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Forgot password?' })).toHaveCount(0)
  await page.goto('/forgot')
  await expect(page.getByText(/Existing valid links still work/)).toBeVisible()
  await expect(page.locator('form')).toHaveCount(0)
  await page.getByTitle('简体中文').click()
  await expect(page.getByText(/已有且未过期的链接仍可使用/)).toBeVisible()
  await fit(page)
})


test('OAuth failure on the login page is generic, localized, and keeps sign-in available', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.route('**/api/state?*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), oauth: ['google'] } })
  })
  await page.goto('/zh/login?error=oauth&error_description=provider-private-details&next=https://example.invalid')
  const alert = page.getByRole('main').getByRole('alert')
  await expect(alert).toHaveText('第三方登录未完成。请重试，或用邮箱和密码登录。')
  await expect(page.locator('body')).not.toContainText('provider-private-details')
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '用 Google 登录' })).toHaveAttribute('href', '/api/auth/oauth/google?lang=zh')
  await fit(page)
  await page.getByTitle('English').click()
  await expect(alert).toHaveText('Third-party sign-in didn’t complete. Try again or log in with your email and password.')
  await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute('href', '/api/auth/oauth/google')
  await fit(page)
  await page.goto('/login?error=provider-private-details')
  await expect(alert).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('provider-private-details')
  await page.goto('/register?error=oauth')
  await expect(alert).toHaveCount(0)
})

test('login errors follow the current site language without relying on Referer or browser locale',async({page})=>{
  await page.setExtraHTTPHeaders({'Accept-Language':'zh-CN'})
  for(const [path,language,message] of [['/login','en','Incorrect email or password.'],['/zh/login','zh','账号或密码错误']]) {
    await page.goto(path)
    await page.locator('input[type="email"]').fill('nonexistent-'+randomUUID()+'@example.invalid')
    await page.locator('input[type="password"]').fill('Test-password-12345')
    const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/login')
    await page.locator('form button[type="submit"]').click()
    const failed=await response
    expect(failed.ok()).toBe(false)
    expect(await failed.request().headerValue('x-tenon-language')).toBe(language)
    expect((await failed.json()).error).toBe(message)
    await expect(page.getByText(message,{exact:true})).toBeVisible()
  }
})

test('Markdown 文档目录与查找、双语无脚本隐私表单',async({page,browser,baseURL})=>{
  await page.goto('/docs')
  await expect(page.getByRole('heading',{name:'Documentation',exact:true})).toBeVisible()
  const toc=page.getByRole('navigation',{name:'On this page'})
  await expect(toc.getByRole('link',{name:'Start here'})).toHaveAttribute('href','#start-here')
  await page.getByRole('searchbox',{name:'Search this page'}).fill('verification')
  await expect(toc.getByRole('link')).toHaveCount(1)
  await page.getByRole('searchbox',{name:'Search this page'}).fill('does-not-exist-426')
  await expect(page.getByRole('status')).toHaveText('No matching sections.')
  const ctx=await browser.newContext({baseURL,javaScriptEnabled:false})
  try {
    const nojs=await ctx.newPage();await nojs.goto('/zh/privacy')
    await expect(nojs.getByRole('heading',{name:'隐私条款',exact:true})).toBeVisible()
    await expect(nojs.getByRole('navigation',{name:'本页目录'}).getByRole('link',{name:'账户与使用记录'})).toBeVisible()
    await nojs.getByRole('group',{name:'注册来源统计'}).getByRole('radio',{name:'关闭'}).check()
    await nojs.getByRole('button',{name:'保存本浏览器的选择'}).click()
    await expect(nojs).toHaveURL('/zh/privacy')
    await expect(nojs.getByRole('group',{name:'注册来源统计'}).getByRole('radio',{name:'关闭'})).toBeChecked()
  } finally{await ctx.close()}
})

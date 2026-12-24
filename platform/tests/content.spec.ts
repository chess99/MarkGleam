import {enabled} from '../src/product'
import {test,expect} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {fit,ensureAdmin,adminPassword} from './e2e'

test.skip(!enabled('content'), 'content 模块未启用')
test.beforeAll(async({request,baseURL})=>ensureAdmin(request,baseURL))

test('中文文章、分类、搜索及无脚本元数据',async({page,request,baseURL})=>{
  const session=await request.post('/api/auth/login',{headers:{Origin:baseURL!},
    data:{email:'operator@example.org',password:adminPassword}})
  expect(session.ok()).toBeTruthy()
  const slug='制作海报'
  const path='/blog/'+encodeURIComponent(slug)
  const published=await request.post('/api/actions/post.publish',{headers:{Origin:baseURL!,'Idempotency-Key':randomUUID()},
    data:{title:'群山 & 海报',body:'## 版画入门\n\n一张有 **层次** 的作品',category:'设计',slug}})
  expect(published.ok()).toBeTruthy()
  const raw=await (await request.get(path)).text()
  expect(raw).toContain('群山 &amp; 海报')
  expect(raw).toContain('property="og:type" content="article"')
  expect(await (await request.get('/sitemap.xml')).text()).toContain(path)
  await page.goto('/zh/blog')
  await page.getByRole('searchbox').fill('版画')
  await page.getByRole('combobox',{name:'分类'}).press('Enter')
  await page.getByRole('option',{name:'设计',exact:true}).click()
  await page.getByText('群山 & 海报',{exact:true}).first().click()
  await expect(page.locator('[data-slot=article-body] strong')).toHaveText('层次')
  for(const path of ['/help','/terms','/cases','/changelog','/privacy']){
    await page.goto('/zh'+path)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
})

test('文章翻页、按需编辑和关联阅读',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  expect((await page.request.post('/api/auth/login',{headers,
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  for(let i=0;i<11;i++){
    const response=await page.request.post('/api/actions/post.publish',{
      headers:{...headers,'Idempotency-Key':randomUUID()},
      data:{slug:'serial-'+i,title:'印刷手记 '+i,category:'装帧',body:'折页'.repeat(90)+'校样 '+i}})
    expect(response.ok()).toBeTruthy()
  }
  await page.goto('/zh/blog')
  await page.getByRole('combobox',{name:'分类'}).press('Enter')
  await page.getByRole('option',{name:'装帧',exact:true}).click()
  await expect(page.getByRole('list',{name:'文章列表'}).getByRole('listitem')).toHaveCount(10)
  await page.getByRole('navigation',{name:'博客'}).getByText('下一页').click()
  await expect(page.getByRole('list',{name:'文章列表'}).getByRole('listitem')).toHaveCount(1)
  await page.getByText('印刷手记 0',{exact:true}).click()
  await expect(page.locator('[data-slot=article-body]')).toContainText('校样 0')
  await expect(page.getByRole('navigation',{name:'继续阅读'}).getByRole('link')).toHaveCount(3)
  await page.getByRole('navigation',{name:'继续阅读'}).getByRole('link').first().click()
  await expect(page.locator('[data-slot=article-body]')).toContainText('校样 10')
  await page.goto('/zh/admin?section=posts')
  await page.getByRole('searchbox').fill('serial-0')
  const detail=page.waitForResponse(r=>r.url().includes('/api/editorial/') && r.request().method()==='GET')
  await page.getByRole('region',{name:'文章工作台'}).getByRole('listitem').filter({hasText:'印刷手记 0'}).getByText('编辑').click()
  expect((await (await detail).json()).slug).toBe('serial-0')
  await expect(page.locator('#post-input')).toHaveValue(/校样 0$/)
  await page.locator('#post-input').fill('修订后的校样')
  await page.getByRole('dialog').getByText('发布',{exact:true}).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.setViewportSize({width:375,height:810})
  await page.goto('/zh/blog/serial-0')
  await expect(page.locator('[data-slot=article-body]')).toHaveText('修订后的校样')
  await fit(page)
})

test('草稿、插图、封面、旧版和归档贯穿真实编辑器',async({page,request,baseURL})=>{
  await ensureAdmin(page.request,baseURL,page.context())
  const slug='editorial-'+randomUUID().slice(0,8)
  await page.goto('/zh/admin?section=posts')
  await page.getByRole('button',{name:'新建文章'}).click()
  const dialog=page.getByRole('dialog')
  await dialog.getByLabel('标题',{exact:true}).fill('山野笔记')
  await dialog.getByLabel('永久路径').fill(slug)
  await dialog.locator('#post-input').fill('春天')
  await dialog.locator('#post-input').evaluate((el:HTMLTextAreaElement)=>el.setSelectionRange(0,el.value.length))
  await dialog.getByRole('button',{name:'加粗'}).click()
  await expect(dialog.locator('#post-input')).toHaveValue('**春天**')
  await dialog.getByRole('button',{name:'保存草稿'}).click()
  await expect(dialog.getByRole('status')).toContainText('草稿已保存')
  expect((await request.get('/api/posts/'+slug)).status()).toBe(404)
  await dialog.locator('input[type=file]').setInputFiles({name:'mountain.png',mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgZuP8DwABNAES0taIMwAAAABJRU5ErkJggg==','base64')})
  await dialog.getByRole('button',{name:'插入正文'}).click()
  await dialog.getByRole('button',{name:'设为封面'}).click()
  const markdown=await dialog.locator('#post-input').inputValue()
  const url=markdown.match(/\((\/api\/blog-images\/[a-f0-9-]+)\)/)![1]
  expect((await request.get(url)).status()).toBe(404)
  await dialog.getByRole('button',{name:'预览',exact:true}).click()
  await expect(dialog.getByRole('img',{name:'插图'})).toBeVisible()
  await dialog.getByRole('button',{name:'发布',exact:true}).click()
  await expect(dialog).toBeHidden()
  await page.goto('/zh/blog/'+slug)
  await expect(page.locator('main img')).toHaveCount(2)
  expect((await request.get(url)).ok()).toBeTruthy()
  await page.goto('/zh/admin?section=posts')
  await page.getByRole('searchbox').fill(slug)
  await page.getByRole('button',{name:'编辑',exact:true}).click()
  await dialog.locator('#post-input').fill('未公开的第二稿')
  await dialog.getByRole('button',{name:'保存草稿'}).click()
  await expect(dialog.getByRole('status')).toContainText('草稿已保存')
  expect((await (await request.get('/api/posts/'+slug)).json()).body).toBe(markdown)
  await dialog.getByRole('combobox',{name:'历史修订'}).press('Enter')
  await page.getByRole('option',{name:/^v2 ·/}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'确认',exact:true}).click()
  await expect(dialog.locator('#post-input')).toHaveValue(markdown)
  await dialog.getByRole('button',{name:'归档',exact:true}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'确认',exact:true}).click()
  await expect(dialog).toBeHidden()
  expect((await request.get(url)).status()).toBe(404)
  expect((await request.get('/api/posts/'+slug)).status()).toBe(404)
  expect(await (await request.get('/sitemap.xml')).text()).not.toContain('/blog/'+slug)
})

test('英文暗色手机的分类键盘操作与文章图片边界', async ({page, baseURL}) => {
  await ensureAdmin(page.request, baseURL, page.context())
  const slug = 'field-notes-' + randomUUID().slice(0, 8), title = 'Field notes ' + slug
  const remoteImage = 'https://editorial.example.invalid/illustration.png'
  const posted = await page.request.post('/api/actions/post.publish', {
    headers: {Origin:baseURL!, 'Idempotency-Key':randomUUID()},
    data: {slug, title, category:'Fieldwork', body:'A quiet morning.\n\n![Unattached illustration](' + remoteImage + ')\n\n> Keep notes\n\n1. Read\n2. Write'},
  })
  expect(posted.ok()).toBeTruthy()
  let outsideRequests = 0
  await page.route(remoteImage, r => { outsideRequests++; return r.abort() })
  await page.setViewportSize({width:360, height:780})
  await page.goto('/blog')
  await page.getByTitle('Toggle theme').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const category = page.getByRole('combobox', {name:'Category'})
  await category.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.type('Fieldwork')
  await page.keyboard.press('Enter')
  await expect(category).toHaveText('Fieldwork')
  await expect(category).toBeFocused()
  await page.getByRole('searchbox', {name:'Search posts'}).fill(slug)
  await page.getByRole('heading', {name:title}).click()
  await expect(page.getByRole('heading', {name:title})).toBeVisible()
  const body = page.locator('[data-slot=article-body]')
  await expect(body).toContainText('Unattached illustration')
  await expect(body.getByRole('img')).toHaveCount(0)
  await expect(body.getByRole('listitem')).toHaveCount(2)
  expect(outsideRequests).toBe(0)
  await fit(page)
  await page.goto('/cases')
  await expect(page.getByRole('heading', {name:'Use cases'})).toBeVisible()
  await fit(page)
})

test('后台分类目录可复用、重命名和恢复',async({page,baseURL})=>{
  await ensureAdmin(page.request,baseURL,page.context())
  const title='专题-'+randomUUID().slice(0,8),newTitle=title+'-新'
  await page.goto('/zh/admin?section=posts')
  await page.getByRole('button',{name:'管理文章分类'}).click()
  const dialog=page.getByRole('dialog')
  await dialog.getByLabel('分类名称').fill(title)
  await dialog.getByRole('button',{name:'添加分类'}).click()
  await dialog.getByRole('button',{name:'重命名 '+title,exact:true}).click()
  await dialog.getByLabel('新名称').fill(newTitle)
  await dialog.getByRole('button',{name:'保存名称'}).click()
  await dialog.getByRole('button',{name:'停用 '+newTitle,exact:true}).click()
  await dialog.getByRole('button',{name:'恢复 '+newTitle,exact:true}).click()
  await expect(dialog.getByRole('button',{name:'停用 '+newTitle,exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button',{name:'新建文章'}).click()
  await expect(dialog.locator('datalist option[value="'+newTitle+'"]')).toHaveCount(1)
  await expect(dialog.locator('datalist option[value="'+title+'"]')).toHaveCount(0)
})

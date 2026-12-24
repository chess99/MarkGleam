import {test,expect} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {enabled,product} from '../src/product'
import {image, posterSamples, posterSamplePath, styles} from '../src/domain/art'
import {fit,ensureAdmin,historySandbox} from './e2e'

test.skip(!enabled('ai') || !enabled('billing'), 'ai 模块未启用')
test.beforeAll(async({request,baseURL})=>ensureAdmin(request,baseURL))

test('访客输入保留，注册、生成、下载和重新打开作品',async({page})=>{
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('/zh/')
  const prompt=page.locator('#prompt')
  await prompt.fill('潮水来信')
  await page.getByRole('button',{name:'16:9'}).click()
  const create=page.getByRole('button',{name:/生成海报/})
  await create.click()
  await expect(page.locator('input[type="email"]')).toBeVisible()
  if(!page.url().includes('/register'))await page.locator('a[href="/zh/register"]').first().click()
  await page.locator('input[name="name"]').fill('创作者')
  await page.locator('input[type="email"]').fill('reader@example.org')
  await page.locator('input[type="password"]').first().fill(randomUUID())
  await page.locator('form button[type="submit"]').first().click()
  await expect(prompt).toHaveValue('潮水来信')
  await create.click()
  const download=page.waitForEvent('download')
  await page.locator('a[download]').first().click()
  const file=await download
  expect(file.suggestedFilename()).toMatch(/\.svg$/)
  expect(await readFile(await file.path(),'utf8')).toContain('<svg')
  await page.goto('/zh/studio')
  await expect(page.getByText('潮水来信').first()).toBeVisible()
  await page.getByRole('button',{name:/潮水来信/}).click()
  await page.getByRole('button',{name:'删除作品',exact:true}).click()
  await page.getByRole('button',{name:'取消',exact:true}).click()
  await expect(page.getByRole('dialog',{name:'作品详情'})).toBeVisible()
  await page.getByRole('button',{name:'删除作品',exact:true}).click()
  await page.getByRole('dialog',{name:'删除作品？'}).getByRole('button',{name:'删除作品',exact:true}).click()
  await expect(page.getByText('潮水来信')).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('潮水来信')).toHaveCount(0)
  for(const path of ['/','/studio','/pricing','/billing','/settings',...(enabled('agents')?['/keys']:[]),
    ...(enabled('support')?['/support']:[]),...(enabled('affiliate')?['/rewards']:[])]){
    await page.setViewportSize({width:375,height:810})
    await page.goto('/zh'+path)
    await expect(page.locator(path==='/'?'#prompt':'h1').first()).toBeVisible()
    await fit(page)
  }
  expect(errors).toEqual([])
})

test('两轮对话可重开、删除，已扣积分不会因删除返还',async({page})=>{
  await page.goto('/zh/register')
  await page.locator('input[name="name"]').fill('读者')
  await page.locator('input[type="email"]').fill('chat-'+randomUUID()+'@example.org')
  await page.locator('input[type="password"]').fill(randomUUID())
  await page.locator('form button[type="submit"]').click()
  await expect(page.locator('#prompt')).toBeVisible()
  await page.goto('/zh/chat')
  const replies=page.getByRole('log').getByRole('article')
  let conversation:string|undefined
  for(const [index,text] of ['写一个春日故事','再帮我取个标题'].entries()){
    await page.getByRole('textbox',{name:'消息',exact:true}).fill(text)
    const accepted=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/actions/ai.chat')
    await page.getByTitle('发送',{exact:true}).click()
    const response=await accepted
    expect(response.ok(),'第 '+(index+1)+' 轮提交 HTTP '+response.status()).toBeTruthy()
    const {id}=await response.json()
    expect(id).toBeTruthy()
    if(index) expect(id).toBe(conversation)
    conversation=id
    // 每轮都要经过预占、流式生成、结算和会话重读，确认本轮正文后再继续。
    await expect(replies.nth(index)).toContainText(text,{timeout:15_000})
    await expect(replies).toHaveCount(index+1)
  }
  await page.reload()
  await expect(page.getByRole('log').getByRole('article')).toHaveCount(2)
  await page.getByTitle('删除对话').click()
  const removed=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/actions/ai.deleteChat')
  await page.getByRole('button',{name:'确认删除'}).click()
  expect((await removed).ok()).toBeTruthy()
  await expect(page.getByRole('log').getByRole('article')).toHaveCount(0)
  await expect.poll(async()=>{
    const snapshot=await (await page.request.get('/api/state')).json()
    return snapshot.data.conversations.length
  }).toBe(0)
  const json=await (await page.request.get('/api/state')).json()
  expect(json.data.balance).toBe(28)
})

test('历史会话翻页、加载更早消息和首轮标题',async({page,baseURL})=>{
  const action=await historySandbox(page,baseURL)
  const {orderId}=await action('billing.checkout',{planId:'spark'})
  await action('billing.pay',{orderId})
  let id:string|undefined
  for(let i=0;i<21;i++){
    const turn=await action('ai.chat',{id,prompt:i?'继续 '+i:'春日序章'})
    id=turn.id
    await action('ai.finish',{taskId:turn.taskId,success:true})
  }
  for(let i=0;i<20;i++)await action('ai.chat',{prompt:'随笔 '+i})
  await page.goto('/zh/chat')
  await page.getByRole('complementary',{name:'最近对话'}).getByRole('button',{name:'下一页'}).click()
  await page.getByRole('complementary',{name:'最近对话'}).getByRole('button',{name:'春日序章'}).click()
  await expect(page.getByRole('log').getByRole('article')).toHaveCount(20)
  await expect(page.getByRole('log').locator('[data-slot="user-message"]').first()).toHaveText('继续 1')
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await page.setViewportSize({width:375,height:810})
  await page.getByRole('button',{name:'Load earlier messages'}).click()
  await expect(page.getByRole('log').getByRole('article')).toHaveCount(21)
  await expect(page.getByRole('log').locator('[data-slot="user-message"]').first()).toHaveText('春日序章')
  await fit(page)
  await page.reload()
  await expect(page.getByRole('heading',{level:1})).toHaveText('春日序章')
})

test('失败提示与音频、文本和动画下载',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  const signup=await page.request.post('/api/auth/register',{headers,
    data:{name:'乐手',email:'media@example.org',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const action=async(name:string,data:object)=>{
    const res=await page.request.post('/api/actions/'+name,{
      headers:{...headers,'Idempotency-Key':randomUUID()},data})
    expect(res.status(),name).toBe(200)
    return res.json()
  }
  await action('ai.create',{kind:'music',prompt:'暮色'})
  await page.goto('/zh/studio')
  await page.getByTitle('English').click()
  await page.getByText('暮色').click()
  await page.getByRole('button',{name:'Simulate failure'}).click()
  await expect(page.locator('.toast').first()).toContainText('Task failed')
  await expect(page.getByText('Saved to library')).toHaveCount(0)
  for(const [kind,ext] of [['music','wav'],['text','txt'],['video','svg']]){
    const {taskId}=await action('ai.create',{kind,prompt:'春日作品 '+kind})
    await action('ai.finish',{taskId,success:true})
    await page.goto('/studio')
    await page.getByText('春日作品 '+kind).click()
    const dialog=page.getByRole('dialog')
    if(kind==='music')await expect(dialog.locator('audio')).toHaveAttribute('src',/media\.wav$/)
    if(kind==='video')await expect(dialog.locator('img')).toHaveAttribute('src',/media\.svg$/)
    const download=page.waitForEvent('download')
    await dialog.locator('a[download]').click()
    const file=await download
    expect(file.suggestedFilename().endsWith('.'+ext)).toBeTruthy()
    const body=await readFile(await file.path())
    if(kind==='music')expect(body.toString('ascii',0,4)).toBe('RIFF')
    else expect(body.toString()).toContain(kind==='video'?'<animateTransform':'春日作品 text')
  }
})

test('作品库区分下载限流与存储未确认，中英和手机主题下仅刷新本地状态',async({page,baseURL})=>{
  const action=await historySandbox(page,baseURL)
  await action('ai.create',{kind:'video',prompt:'后台交付样例'})
  await page.goto('/zh/studio')
  const state=await page.evaluate(async()=> (await fetch('/api/state')).json())
  state.sandbox=false
  const item=state.data.tasks[0]
  Object.assign(item,{provider:'replicate',progress:'download_throttled'})
  let submissions=0
  await page.route('**/api/state*',route=>route.fulfill({json:state}))
  await page.route('**/api/ai/run',route=>{submissions++;return route.abort()})
  await page.reload()
  await page.getByRole('button',{name:/后台交付样例/}).click()
  await expect(page.getByRole('status').filter({hasText:'作品下载受限'})).toBeVisible()
  await page.getByRole('button',{name:'刷新',exact:true}).click()
  await expect(page.getByText('作品下载受限，将稍后重试下载')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await page.setViewportSize({width:375,height:810})
  Object.assign(item,{status:'failed',progress:'storage_unconfirmed',error:'媒体生成未完成'})
  await page.reload()
  await page.getByRole('button',{name:/后台交付样例/}).click()
  await expect(page.getByText('File storage was not confirmed.',{exact:false})).toBeVisible()
  await expect(page.getByRole('button',{name:'Retry',exact:true})).toHaveCount(0)
  await fit(page);expect(submissions).toBe(0)
})

test('内置海报按需请求：双语首页正文不重复嵌入 SVG', async ({request}) => {
  test.skip(product.home !== '/','仅用于创作台首页')
  for (const language of [0,1]) {
    const response = await request.get(language ? '/' : '/zh/')
    expect(response.status()).toBe(200)
    const html = await response.text()
    expect(Buffer.byteLength(html)).toBeLessThan(64*1024)
    for (let i=0; i<posterSamples.length; i++) {
      const url=posterSamplePath(i,language)
      expect(html).toContain('src="'+url+'"')
      const asset=await request.get(url)
      expect(asset.headers()['content-type']).toMatch(/image\/svg\+xml/)
      expect(await asset.text()).toBe(image(posterSamples[i][language],styles[i]+':3:4'))
    }
  }
})

test('创作台样式与比例、预览工具和手机对话记录键盘操作', async ({page, baseURL}, testInfo) => {
  const capture = async (name: string, fullPage = false) => {
    const path = testInfo.outputPath(name + '.png')
    await page.screenshot({path,fullPage})
    await testInfo.attach(name, {path,contentType:'image/png'})
  }
  const action = await historySandbox(page, baseURL)
  const first = await action('ai.chat', {prompt: '山径笔记'})
  await action('ai.finish', {taskId: first.taskId, success: true})
  const second = await action('ai.chat', {prompt: '林间来信'})
  await action('ai.finish', {taskId: second.taskId, success: true})
  await page.goto('/zh/')
  const preview = page.getByRole('region', {name:'作品预览'})
  const tools = page.getByRole('group', {name:'预览工具'})
  const style = page.getByRole('group', {name:'视觉风格'}).getByRole('button', {name:'几何'})
  await style.click()
  await expect(style).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', {name:'16:9'}).click()
  const bounds = await preview.locator('img').boundingBox()
  expect(bounds!.height).toBeGreaterThan(100)
  await tools.getByRole('button', {name:'放大'}).click()
  await expect(tools.getByRole('button', {name:'适应画布'})).toHaveText('113%')
  await tools.getByRole('button', {name:'适应画布'}).click()
  await tools.getByRole('button', {name:'查看大图'}).click()
  await expect(page.getByRole('dialog', {name:'作品预览'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await fit(page)
  await capture('studio-zh-desktop')

  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await page.setViewportSize({width:320,height:720})
  await expect(page.getByRole('heading', {name:'AI Studio'})).toBeVisible()
  await expect(page.getByRole('button', {name:'16:9'})).toHaveAttribute('aria-pressed', 'true')
  await fit(page)
  await expect(page.getByRole('region',{name:'Preview'}).getByRole('img')).toHaveAttribute('alt', await page.getByLabel('Prompt',{exact:true}).inputValue())
  await capture('studio-en-mobile-dark', true)
  await page.getByRole('group',{name:'Format'}).getByRole('button',{name:'Music'}).click()
  await expect(page.getByText('Your output will appear here')).toBeVisible()
  await expect(page.getByRole('group',{name:'Preview controls'})).toHaveCount(0)

  await page.goto('/chat')
  const recent = page.getByRole('button', {name:'Recent chats',exact:true})
  await recent.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', {name:'Recent chats'})
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', {name:'山径笔记'}).click()
  await expect(page.getByRole('heading', {level:1})).toHaveText('山径笔记')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('log').getByRole('article')).toHaveCount(1)
  const msg = page.getByRole('textbox', {name:'Message',exact:true})
  await expect(msg).toHaveCSS('resize','none')
  expect((await msg.boundingBox())!.height).toBeLessThan(85)
  await msg.fill('one')
  await msg.press('Shift+Enter')
  await msg.press('b')
  await expect(msg).toHaveValue('one\nb')
  await page.getByRole('button', {name:'Delete chat'}).click()
  await page.getByRole('button', {name:'Cancel',exact:true}).click()
  await expect(page.getByRole('log').getByRole('article')).toHaveCount(1)
  await fit(page)
  await capture('chat-en-mobile-dark')
})

test('创作台与对话的生成服务可用方向键选择，无外部请求', async ({page,baseURL}) => {
  await historySandbox(page,baseURL)
  await page.goto('/zh/')
  const state = await page.evaluate(async () => (await fetch('/api/state')).json())
  state.sandbox = false
  state.providers = {...state.providers, models:['alpha','beta'], chatModels:['openai:alpha','openai:beta'], imageProviders:['alpha','beta']}
  await page.route('**/api/state*', route => route.fulfill({json: state}))
  const external:string[]=[]
  await page.route(url => url.origin !== baseURL && ['http:', 'https:'].includes(url.protocol), route => {
    external.push(route.request().url())
    return route.abort()
  })
  for (const path of ['/zh/', '/zh/chat']) {
    await page.goto(path)
    const trigger = page.getByRole('combobox', {name:path.endsWith('/chat')?'对话模型':'生成服务'})
    await trigger.focus()
    await trigger.press('Enter')
    const list = page.getByRole('listbox')
    // 列表出现时，焦点可能还在触发按钮上。等待真实键盘焦点再导航和确认。
    await expect(list.getByRole('option',{name:/alpha$/})).toBeFocused()
    await page.keyboard.press('End')
    await expect(list.getByRole('option',{name:/beta$/})).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(list).toHaveCount(0)
    await expect(trigger).toContainText('beta')
  }
  expect(external).toEqual([])
})

test('直达页面先恢复本标签页的草稿，再接受第一行输入', async ({page, request}) => {
  for (const [path, id] of [['/zh/chat','chat-message'],['/zh/','prompt']]) {
    // An editable server-rendered field can accept a real keystroke before React restores the saved draft.
    const html = await (await request.get(path)).text()
    const field = html.match(/<textarea\b[^>]*>/g)?.find(tag => tag.includes('id="' + id + '"'))
    expect(field).toBeDefined()
    expect(field).toMatch(/\sdisabled(?:=|\s|>)/)
  }
  await page.addInitScript(() => {
    sessionStorage.setItem('chat-draft', '保留的草稿')
    sessionStorage.setItem('draft', JSON.stringify({kind:'text',prompt:'保留的说明',theme:0,ratio:'3:4'}))
  })
  for (const [path, name, saved] of [['/zh/chat','消息','保留的草稿'],['/zh/','创作描述','保留的说明']]) {
    await page.goto(path)
    const box = page.getByRole('textbox', {name,exact:true})
    await expect(box).toBeEditable()
    await expect(box).toHaveValue(saved)
    await box.fill(saved + '。')
    await expect(box).toHaveValue(saved + '。')
  }
})

test('预占回执丢失后刷新并核对同一轮，已确认回复支持 Markdown 且不加载远程图片',async ({page,baseURL})=>{
  // route.fetch() goes to Nitro, so the session must originate in that same test database.
  const signup = await page.request.post('/api/auth/register', { headers: { origin: baseURL! },
    data: { email: 'chat-recovery-' + randomUUID() + '@example.invalid', name: 'Reader', password: randomUUID() } })
  expect(signup.ok(), 'register through the running sandbox').toBe(true)
  expect((await (await page.request.get('/api/state')).json()).user).toBeTruthy()
  const external:string[]=[], keys:string[]=[]
  await page.route(url=>url.origin!==baseURL && ['http:','https:'].includes(url.protocol),route=>{external.push(route.request().url());return route.abort()})
  let first=true
  await page.route('**/api/actions/ai.chat',async route=>{
    keys.push(route.request().headers()['idempotency-key'])
    if(!first)return route.continue()
    first=false
    const accepted=await route.fetch()
    expect(accepted.ok(), 'server accepted the turn before recovery; HTTP ' + accepted.status()).toBe(true)
    await route.abort()
  })
  await page.goto('/chat')
  const initial=(await (await page.request.get('/api/state')).json()).data
  await page.getByRole('textbox',{name:'Message',exact:true}).fill('**bold** ![f](https://x.invalid/i)\n\n|A|B|\n|-|-|\n|1|2|\n\n```js\nconst n=1\n```\n\nend')
  await page.getByTitle('Send',{exact:true}).click()
  await expect(page.getByRole('button',{name:'Recover last send'})).toBeVisible()
  await page.reload();await page.getByRole('button',{name:'Recover last send'}).click()
  const answer=page.getByRole('article',{name:'AI reply'})
  await expect(answer.locator('strong').first()).toHaveText('bold')
  await expect(answer.locator('img')).toHaveCount(0)
  await expect(answer.getByRole('columnheader',{name:'A',exact:true}).first()).toBeVisible()
  await expect(answer.locator('pre .hljs-keyword').first()).toHaveText('const')
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
    writeText:async(text:string)=>{document.documentElement.dataset.copied=text}
  }}))
  await answer.locator('pre').first().locator('..').getByTitle('Copy',{exact:true}).click()
  expect(await page.locator('html').getAttribute('data-copied')).toBe('const n=1\n')
  expect(keys.length).toBe(2);expect(new Set(keys).size).toBe(1)
  const final=(await (await page.request.get('/api/state')).json()).data
  expect(final.balance).toBe(initial.balance-1);expect(final.reserved).toBe(0);expect(external).toEqual([])
})

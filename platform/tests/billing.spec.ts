import {test,expect} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {enabled} from '../src/product'
import {fit,ensureAdmin,adminPassword,historySandbox} from './e2e'

test.skip(!enabled('billing'), 'billing 模块未启用')
test.beforeAll(async({request,baseURL})=>ensureAdmin(request,baseURL))

test('注册后购买积分并确认余额',async({page})=>{
  await page.goto('/zh/register')
  await page.locator('input[name="name"]').fill('客户')
  await page.locator('input[type="email"]').fill('paying@example.org')
  await page.locator('input[type="password"]').fill(randomUUID())
  await page.locator('form button[type="submit"]').click()
  await expect(page).toHaveURL('/zh/')
  if(enabled('ai'))await expect(page.locator('#prompt')).toBeVisible()
  await page.goto('/zh/pricing')
  await page.getByRole('button',{name:'购买积分'}).click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('$9')
  await dialog.getByRole('button',{name:/确认支付/}).click()
  await expect(page).toHaveURL(/\/billing/)
  await expect(page.locator('a[href="/zh/billing"]').filter({hasText:'130'}).first()).toBeVisible()
})

test('管理员发布套餐，定价页同步，移动后台不溢出',async({page,baseURL})=>{
  const session=await page.request.post('/api/auth/login',{headers:{Origin:baseURL!},
    data:{email:'operator@example.org',password:adminPassword}})
  expect(session.ok()).toBeTruthy()
  await page.goto('/zh/admin?section=catalog')
  await page.getByRole('button',{name:'新增套餐'}).click()
  const dialog=page.getByRole('dialog')
  for(const [key,value] of Object.entries({name:'小批量印刷',id:'mini-print',credits:'20',price:'2.99'})){
    await dialog.locator('input[name="'+key+'"]').fill(value)
  }
  await dialog.getByRole('button',{name:'保存套餐'}).click()
  await expect(dialog).toBeHidden()
  await page.goto('/zh/pricing')
  await expect(page.getByText('小批量印刷',{exact:true})).toBeVisible()
  await expect(page.getByText('$2.99',{exact:true})).toBeVisible()
  await page.setViewportSize({width:360,height:780})
  for(const tab of ['overview','catalog','users','orders','codes',...(enabled('ai')?['tasks']:[]),...(enabled('agents')?['approvals']:[])]){
    await page.goto('/zh/admin?section='+tab)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
})

test('后台发放积分、筛选订单和移动端兑换码翻页',async({page,request,baseURL})=>{
  const headers={Origin:baseURL!}
  const email='grant@example.org'
  const signup=await request.post('/api/auth/register',{headers,data:{email,name:'分页成员',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const post=(op:string,data:object)=>page.request.post('/api/actions/'+op,{
    headers:{...headers,'Idempotency-Key':randomUUID()},data})
  expect((await page.request.post('/api/auth/login',{headers,
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  expect((await post('redeem.create',{amount:12,limit:2,count:12,days:7})).ok()).toBeTruthy()
  await page.goto('/zh/admin')
  await expect(page.getByRole('list',{name:'每日注册和订单'}).getByRole('listitem')).toHaveCount(7)
  await page.goto('/zh/admin?section=users')
  await page.getByRole('searchbox').fill(email)
  await page.getByRole('button',{name:'分页成员'}).click()
  const modal=page.getByRole('dialog')
  await expect(modal).toContainText(email)
  await modal.getByRole('button',{name:'发放积分'}).click()
  await modal.locator('input[name="amount"]').fill('7')
  await modal.getByRole('button',{name:'确认发放'}).click()
  await expect(modal).toContainText('管理员发放了 7 点积分')
  expect((await (await request.get('/api/state')).json()).data.balance).toBe(37)
  await page.keyboard.press('Escape')
  await page.goto('/zh/admin?section=orders')
  await page.getByRole('button',{name:'筛选用户'}).click()
  await modal.getByRole('searchbox').fill(email)
  await modal.getByRole('button',{name:/分页成员/}).click()
  await expect(page.locator('.pager')).toContainText('共 0 条')
  await page.getByRole('button',{name:'清除筛选'}).click()
  await fit(page)
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await page.setViewportSize({width:360,height:780})
  await page.goto('/admin?section=codes')
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  const inventory=page.getByRole('region',{name:'Redemption codes'})
  await expect(inventory.locator('.pager')).toContainText('12 records')
  await inventory.getByTitle('Next page').click()
  await expect(inventory.locator('tbody tr')).toHaveCount(2)
  await fit(page)
  await inventory.getByTitle('Previous page').click()
  await expect(inventory.locator('tbody tr')).toHaveCount(10)
  await inventory.getByRole('searchbox').fill('no-match')
  await expect(inventory.getByText('No matches. Clear filters')).toBeVisible()
  await inventory.getByText('No matches. Clear filters').click()
  await expect(inventory.locator('tbody tr')).toHaveCount(10)
  await fit(page)
})

test('复用首屏之外的月付订单，历史翻页后继续支付',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  const signup=await page.request.post('/api/auth/register',{headers,
    data:{name:'订阅用户',email:'older-order@example.org',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const checkout=async(planId:string)=>{
    const response=await page.request.post('/api/actions/billing.checkout',{
      headers:{...headers,'Idempotency-Key':randomUUID()},data:{planId}})
    expect(response.ok()).toBeTruthy()
    return (await response.json()).orderId
  }
  const id=await checkout('studio-month')
  for(let i=0;i<21;i++)await checkout('spark')
  await page.goto('/zh/pricing')
  const detail=page.waitForResponse(r=>r.url().endsWith('/api/actions/billing.order'))
  await page.getByRole('button',{name:'按月订阅'}).click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText(id)
  expect((await (await detail).json()).id).toBe(id)
  await dialog.getByRole('button',{name:'稍后支付'}).click()
  await page.goto('/zh/billing')
  const orders=page.getByRole('navigation',{name:'订单'})
  await orders.getByText('下一页').click()
  const row=page.getByRole('listitem').filter({hasText:id})
  await expect(row).toBeVisible()
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await page.setViewportSize({width:375,height:810})
  await fit(page)
  await row.getByRole('button',{name:'Pay',exact:true}).click()
  await expect(dialog).toContainText(id)
  await dialog.getByRole('button',{name:/Confirm payment/}).click()
  await expect(dialog).toBeHidden()
  await expect(row).toContainText('paid')
  await page.getByRole('navigation',{name:'Orders'}).getByText('Previous').click()
  await expect(row).toHaveCount(0)
  await page.goto('/inbox')
  await page.getByRole('navigation',{name:'Activity'}).getByText('Next').click()
  await expect(page.getByText('Page 2')).toBeVisible()
  await fit(page)
})

test('扫码支付通过单笔订单轮询，入账后刷新工作区',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  expect((await page.request.post('/api/auth/register',{headers,
    data:{name:'扫码用户',email:'scan@example.org',password:randomUUID()}})).ok()).toBeTruthy()
  // 只模拟浏览器中的扫码渠道。订单创建、精确查询和入账均使用本机沙盒。
  await page.route('**/api/state?*',async route=>{
    const response=await route.fetch()
    const state=await response.json()
    state.sandbox=false
    state.providers.payments=['scan']
    await route.fulfill({response,json:state})
  })
  let orderId=''
  await page.route('**/api/payments/scan/session',route=>{
    orderId=route.request().postDataJSON().orderId
    return route.fulfill({json:{qr:'/tenon.svg'}})
  })
  await page.goto('/zh/pricing')
  await page.getByRole('region').filter({hasText:'$9'}).getByRole('button',{name:'购买积分'}).click()
  const dialog=page.getByRole('dialog')
  const getOrder=()=>page.waitForResponse(r=>r.url().endsWith('/api/actions/billing.order'))
  const scan=dialog.getByRole('button',{name:/scan/})
  await expect(scan).toBeEnabled()
  const ready=getOrder()
  await scan.click()
  await ready
  await expect(dialog.getByRole('img')).toBeVisible()
  const check=getOrder()
  await dialog.getByText('刷新支付状态').click()
  expect((await (await check).json()).status).toBe('pending')
  const poll=getOrder()
  const paid=await page.request.post('/api/actions/billing.pay',{
    headers:{...headers,'Idempotency-Key':randomUUID()},data:{orderId}})
  expect(paid.ok()).toBeTruthy()
  expect((await (await poll).json()).status).toBe('paid')
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/\/billing/)
  await expect(page.getByRole('banner').getByRole('link',{name:'130',exact:true})).toHaveAttribute('href','/zh/billing')
})

test('order detail refresh reads the scoped local order without settling or refunding it',async({page,baseURL})=>{
  const action=await historySandbox(page,baseURL)
  const {orderId}=await action('billing.checkout',{planId:'spark'})
  const userId=(await action('billing.order',{orderId})).userId
  await page.goto('/zh/admin?section=orders')
  await page.getByRole('button',{name:'筛选用户'}).click()
  await page.getByRole('dialog').locator('.row').filter({hasText:'history@example.org'}).getByRole('button').click()
  const observed=page.waitForResponse(r=>r.url().endsWith('/api/actions/billing.orders') &&
    r.request().postDataJSON().orderId===orderId)
  await page.getByRole('button',{name:'spark',exact:true}).click()
  expect((await observed).request().postDataJSON()).toEqual({orderId,userId,limit:1})
  const dialog=page.getByRole('dialog')
  const refresh=dialog.getByRole('button',{name:'刷新本地记录'})
  await expect(dialog.getByRole('status')).toContainText('本地记录读取时间')
  await expect(dialog.getByRole('button',{name:'退款',exact:true})).toHaveCount(0)
  expect((await action('billing.order',{orderId})).status).toBe('pending')
  await action('billing.pay',{orderId})
  await refresh.click()
  await expect(dialog).toContainText('本地入账时间')
  await expect(dialog.getByRole('button',{name:'退款',exact:true})).toBeVisible()
  expect((await action('billing.order',{orderId})).status).toBe('paid')

  await page.route('**/api/actions/billing.orders',async route=>{
    if(route.request().postDataJSON().orderId===orderId) await route.fulfill({status:503,json:{error:'test'}})
    else await route.fallback()
  }, {times:1})
  await refresh.click()
  await expect(dialog.getByRole('status')).toContainText('本地记录读取失败')
  await expect(dialog.getByRole('button',{name:'退款',exact:true})).toHaveCount(0)
  await refresh.click()
  await expect(dialog.getByRole('button',{name:'退款',exact:true})).toBeVisible()
})

test('投稿审核按关联买家读取订单并刷新本地状态',async({page,request,baseURL})=>{
  test.skip(!enabled('showcase'),'showcase disabled')
  const headers={Origin:baseURL!}
  const email='review-'+randomUUID()+'@example.org'
  expect((await request.post('/api/auth/register',{headers,data:{email,name:'Review buyer',password:randomUUID()}})).ok()).toBeTruthy()
  const buyer=(await (await request.get('/api/state')).json()).user.id
  const action=async(op:string,data:object)=>{
    const response=await request.post('/api/actions/'+op,{headers:{...headers,'Idempotency-Key':randomUUID()},data})
    expect(response.ok()).toBeTruthy()
    return response.json()
  }
  const {orderId}=await action('submission.create',{title:'Local review exercise',body:'Synthetic review',url:'https://example.org/'})
  await action('billing.pay',{orderId})
  expect((await page.request.post('/api/auth/login',{headers,
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  let result:'real'|'mismatch'|'forbidden'='real'
  const reads:unknown[]=[]
  await page.route('**/api/actions/billing.orders',async route=>{
    reads.push(route.request().postDataJSON())
    if(result==='mismatch') await route.fulfill({json:{items:[{id:orderId,userId:'wrong-buyer',planId:'submission',status:'refunded'}]}})
    else if(result==='forbidden') await route.fulfill({status:403,json:{}})
    else await route.continue()
  })
  await page.goto('/zh/admin?section=submissions')
  const row=page.locator('.list .row').filter({hasText:'Local review exercise'})
  await expect(row).toContainText('内容状态')
  await expect(row.getByRole('button',{name:'通过',exact:true})).toBeVisible()
  expect(reads).toEqual([])
  await row.getByRole('button',{name:'查看本地订单状态'}).click()
  const dialog=page.getByRole('dialog',{name:'投稿订单'})
  const orderStatus=dialog.getByRole('status').filter({hasText:'本地订单状态'})
  await expect(orderStatus).toContainText('已付款')
  await expect(dialog).toContainText('内容状态（审核列表）')
  expect(reads).toEqual([{orderId,userId:buyer,limit:1}])
  result='mismatch'
  await dialog.getByRole('button',{name:'刷新本地记录'}).click()
  await expect(orderStatus).toContainText('未知')
  await expect(orderStatus.locator('.badge')).toHaveCount(0)
  result='forbidden'
  await dialog.getByRole('button',{name:'刷新本地记录'}).click()
  await expect(orderStatus).toContainText('未知')
  await expect(orderStatus.locator('.badge')).toHaveCount(0)
  await page.keyboard.press('Escape')
  result='real'
  await row.getByRole('button',{name:'退回修改',exact:true}).click()
  await page.getByLabel('给作者的说明').fill('请补上项目介绍')
  await page.getByRole('button',{name:'确认并通知作者'}).click()
  await expect(row.locator('.badge')).toHaveText('待修改')
  await row.getByRole('button',{name:'查看本地订单状态'}).click()
  await expect(orderStatus).toContainText('已付款')
  expect(reads).toHaveLength(4)
})

test('手机英文暗色：键盘下单携带三个报价字段，人民币价格变动后不建单', async ({page,baseURL}) => {
  const action = await historySandbox(page, baseURL)
  const plan = {id:'quote-check', name:'Quoted plan', price:700, cnyPrice:5000, credits:70, interval:'once', enabled:true}
  await action('billing.plan', plan)
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
  await page.setViewportSize({width:360,height:780})
  await page.goto('/pricing')
  const card = page.getByRole('region',{name:'Quoted plan',exact:true})
  const buy = card.getByRole('button',{name:'Buy credits'})
  await expect(card).toContainText('$7')
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await fit(page)
  await action('billing.plan', {...plan, cnyPrice:5100})
  const response = page.waitForResponse(r=>r.url().endsWith('/actions/billing.checkout'))
  await buy.focus()
  await page.keyboard.press('Enter')
  const refusal = await response
  expect(refusal.request().postDataJSON()).toEqual({planId:plan.id,expectedPrice:700,expectedCredits:70,expectedCnyPrice:5000})
  expect(refusal.status()).toBe(409)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await action('my.orders',{limit:5,offset:0})).items).toHaveLength(0)
})

test('单码停用不影响已兑权益，管理员只撤销选中的一笔',async({page,request,baseURL})=>{
  const origin={Origin:baseURL!}
  const signup=await request.post('/api/auth/register',{headers:origin,
    data:{name:'兑换验收',email:randomUUID()+'@example.org',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const userId=(await signup.json()).user.id
  const wallet=async()=>(await (await request.get('/api/state')).json()).data.balance as number
  const initial=await wallet()
  expect((await page.request.post('/api/auth/login',{headers:origin,
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  const issue=async(amount:number)=>{
    const response=await page.request.post('/api/actions/redeem.create',{
      headers:{...origin,'Idempotency-Key':randomUUID()},data:{amount,days:7,limit:2,creditDays:2}})
    expect(response.ok()).toBeTruthy()
    return (await response.json()).code as string
  }
  const code=await issue(31), other=await issue(7)
  for(const value of [code,other]) expect((await request.post('/api/actions/credits.redeem',{
    headers:{...origin,'Idempotency-Key':randomUUID()},data:{code:value}})).ok()).toBeTruthy()
  expect(await wallet()).toBe(initial+38)
  await page.goto('/zh/admin?section=codes')
  const section=page.getByRole('region',{name:'兑换码',exact:true})
  await section.getByRole('searchbox').fill(code)
  const row=section.getByRole('row').filter({hasText:code})
  await expect(row).toContainText('2 天兑得积分有效期')
  await row.getByRole('button',{name:'停用此码'}).click()
  await expect(row.getByText('已停用')).toBeVisible()
  expect(await wallet()).toBe(initial+38)
  await row.getByRole('button',{name:'领取记录'}).click()
  await page.getByRole('dialog').getByRole('row').filter({hasText:userId}).getByRole('button',{name:'撤销此笔'}).click()
  const dialog=page.getByRole('dialog',{name:'确认撤销一笔兑换'})
  await expect(dialog).toContainText('不追缴已使用积分')
  await dialog.getByRole('button',{name:'确认撤销'}).click()
  await expect(page.getByRole('dialog').getByRole('row').filter({hasText:userId})).toContainText('已撤销')
  expect(await wallet()).toBe(initial+7)
})

test('先核价再下单，停用促销不改已确认的折后订单', async({page,baseURL})=>{
  const action=await historySandbox(page,baseURL!)
  const code='MOBILE12',planId='spark'
  await action('billing.promoCreate',{code,planId,basisPoints:1250,startsAt:Date.now()-1000,expiresAt:Date.now()+86400000})
  await page.setViewportSize({width:390,height:844})
  await page.goto('/zh/pricing')
  const card=page.locator('section').filter({has:page.getByRole('button',{name:'购买积分',exact:true})}).last()
  await card.getByText('有促销码？',{exact:true}).click()
  await card.getByRole('textbox',{name:'商品促销码'}).fill(code.toLowerCase())
  await card.getByRole('button',{name:'核对折后价'}).click()
  await expect(card.getByRole('status')).toContainText('7.88')
  await card.getByRole('button',{name:'按折后价下单'}).click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('7.88')
  await action('billing.promoState',{code,status:'paused'})
  await dialog.getByRole('button',{name:/确认支付/}).click()
  await expect(page).toHaveURL(/billing/)
  await expect(page.getByRole('list',{name:'订单'})).toContainText('7.88')
  await page.goto('/pricing')
  const english=page.locator('section').filter({has:page.getByRole('button',{name:'Buy credits',exact:true})}).last()
  await english.getByText('Have a promo code?',{exact:true}).click()
  await english.getByRole('textbox',{name:'Product promo code'}).fill(code)
  await english.getByRole('button',{name:'Check discounted price'}).click()
  await expect(english.getByRole('alert')).toBeVisible()
  await expect(english.getByRole('button',{name:'Order at this price'})).toHaveCount(0)
  await fit(page)
})

test('正式模式回跳显示独立商户核实结果；篡改网址价格或 success 不产生权益',async({page,baseURL})=>{
  const {sqliteStore}=await import('../src/platform/local.ts'),{createApi}=await import('../src/platform/api.ts')
  const db=await sqliteStore(':memory:','production')
  const env={BETTER_AUTH_SECRET:randomUUID()+randomUUID(),APP_URL:baseURL!.replace('http:','https:'),STRIPE_SECRET_KEY:'test-key',STRIPE_WEBHOOK_SECRET:'fixture',PAYMENT_TEST_MODE:'true'}
  const api=createApi(db,env)
  const post=(path:string,body:object,cookie='')=>api(new Request(env.APP_URL+'/api/'+path,{method:'POST',
    headers:{origin:env.APP_URL,cookie,'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify(body)}))
  const signup=await post('auth/register',{name:'Payment tester',email:'return@example.org',password:randomUUID()})
  expect(signup.status).toBe(200)
  const cookie=signup.headers.get('set-cookie')!.split(';')[0]
  const order=await post('actions/billing.checkout',{planId:'spark'},cookie)
  const {orderId}=await order.json();expect(order.status).toBe(200)
  let confirmed=false,reads=0
  const native=globalThis.fetch
  // 仅处置该进程内的合成 Stripe 地址；浏览器业务请求映射到独立内存库，不依赖测试站点的商户配置。
  globalThis.fetch=async(input,opts)=>{
    if(!String(input).startsWith('https://api.stripe.com/v1/')) throw Error('unmocked merchant request')
    if(opts?.method==='POST')return Response.json({id:'cs_fixture',url:'https://checkout.stripe.com/example'})
    reads++
    return Response.json({id:'cs_fixture',mode:'payment',client_reference_id:orderId,livemode:false,status:confirmed?'complete':'open',
      payment_status:confirmed?'paid':'unpaid',currency:'usd',amount_total:900,
      payment_intent:{id:'pi_fixture',livemode:false,status:'succeeded',amount:900,amount_received:900,currency:'usd',
        latest_charge:{payment_intent:'pi_fixture',livemode:false,paid:true,captured:true,amount:900,amount_captured:900,currency:'usd',amount_refunded:0,refunded:false,disputed:false}}})
  }
  try {
    expect((await post('payments/stripe/session',{orderId},cookie)).status).toBe(200)
    // Keep the secure production cookie inside the in-process HTTPS API fixture, not the browser's HTTP origin.
    await page.route('**/api/**',async route=>{
      const req=route.request(),url=new URL(req.url()),body=req.postDataBuffer()
      const response=await api(new Request(env.APP_URL+url.pathname+url.search,{method:req.method(),headers:{...await req.allHeaders(),origin:env.APP_URL,cookie},body:body&&Uint8Array.from(body)}))
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())})
    })
    await page.goto('/billing?checkout='+orderId+'&success=true&amount=1')
    await expect(page.getByText('Payment is not confirmed yet.',{exact:false})).toBeVisible()
    const check=page.getByRole('button',{name:'Check with payment provider'}).first()
    confirmed=true;await check.click()
    await expect(page.getByText('Payment confirmed. Benefits have been recorded.')).toBeVisible()
    expect(reads).toBeGreaterThanOrEqual(2)
    const exact=await(await post('actions/billing.order',{orderId},cookie)).json()
    expect([exact.status,exact.amount]).toEqual(['paid',900])
  } finally { globalThis.fetch=native;await db.close() }
})

test('登录和注册保留订单定位与语言，登录后在原账单查单', async({page})=>{
  await page.goto('/zh/billing?checkout=return_7&token=discard')
  await page.getByRole('link',{name:'没有账户？免费注册'}).click()
  await expect(page.getByRole('heading',{name:'创建账户'})).toBeVisible()
  expect(new URL(page.url()).searchParams.get('callbackUrl')).toBe('/billing?checkout=return_7')
  expect(page.url()).not.toContain('discard')
  await page.locator('input[name=name]').fill('读者')
  await page.locator('input[name=email]').fill(randomUUID()+'@example.invalid')
  await page.locator('input[name=password]').fill(randomUUID())
  await page.locator('form button[type=submit]').click()
  await expect(page).toHaveURL(/\/zh\/billing\?checkout=return_7$/)
  await expect(page.getByRole('heading',{name:'账单与积分'})).toBeVisible()
})

test('商品逐一匹配渠道，促销仅显示可预付币种，处理中订单只能查单', async({page,baseURL})=>{
  const registered = await page.request.post('/api/auth/register',{headers:{Origin:baseURL!},
    data:{name:'Buyer',email:randomUUID()+'@example.org',password:randomUUID()}})
  expect(registered.ok()).toBeTruthy()
  // 复用本机账户，只替换商户配置和订单快照，不连接外部收银台。
  await page.route('**/api/state?*',async route=>{
    const response=await route.fetch()
    const state=await response.json()
    state.sandbox=false
    Object.assign(state.providers,{payments:['creem','alipay'],creemOneTimePlans:['spark'],creemAutoPlans:[],cnyPrices:{}})
    const plans=state.data.plans
    state.data.plans=[
      {...plans.find((p:{id:string})=>p.id==='spark'),name:'USD only',cnyPrice:undefined},
      {...plans.find((p:{id:string})=>p.id==='studio-month'),name:'CNY only',cnyPrice:9900},
      {...plans.find((p:{id:string})=>p.id==='studio-year'),name:'Unmapped',cnyPrice:undefined},
    ]
    state.data.orders=[{id:'awaiting_creem',status:'pending',paymentProvider:'creem',paymentProcessing:true,
      planId:'spark',planName:'USD only',amount:900,currency:'USD',credits:100,interval:'once',createdAt:Date.now()}]
    state.data.subscription={status:'active',automatic:false,planId:'studio-year',expiresAt:Date.now()+86400000}
    await route.fulfill({response,json:state})
  })
  await page.route('**/api/actions/billing.promoQuote',route=>route.fulfill({json:{
    code:'SAVE10',basisPoints:1000,listPrice:1900,listCnyPrice:9900,amount:1710,cnyPrice:8910,
  }}))
  await page.route('**/api/payments/status',route=>route.fulfill({json:{status:'processing'}}))
  await page.goto('/zh/pricing')
  const card=(name:string)=>page.getByRole('region',{name,exact:true})
  await expect(card('USD only')).toContainText('$9')
  await expect(card('CNY only')).toContainText('¥99')
  await expect(card('CNY only')).not.toContainText('$')
  await expect(card('Unmapped').getByRole('button')).toBeDisabled()
  await expect(card('Unmapped')).not.toContainText('$')
  await expect(card('Unmapped').locator('details')).toHaveCount(0)
  await card('CNY only').locator('summary').click()
  await card('CNY only').getByRole('textbox').fill('SAVE10')
  await card('CNY only').getByRole('button',{name:'核对折后价'}).click()
  await expect(card('CNY only').getByRole('status')).toContainText('¥89.10')
  await expect(card('CNY only')).not.toContainText('$')
  await card('USD only').getByRole('button',{name:'购买积分'}).click()
  const dialog=page.getByRole('dialog')
  await expect(dialog.getByRole('button',{name:/creem/})).toBeEnabled()
  await expect(dialog.getByRole('button',{name:/支付宝/})).toHaveCount(0)
  await dialog.getByRole('button',{name:'稍后支付'}).click()
  await page.goto('/welcome')
  const preview=page.locator('[data-block="pricing"]')
  await expect(preview).toContainText('¥99')
  await expect(preview).not.toContainText('Unmapped')
  await expect(preview).not.toContainText('$19')
  if(enabled('showcase')){
    await page.goto('/showcase')
    await expect(page.getByRole('button',{name:'Submit a project'})).toBeDisabled()
  }
  await page.goto('/billing')
  const row=page.getByRole('listitem').filter({hasText:'awaiting_creem'})
  await expect(row).toContainText('Payment processing')
  await expect(row.getByRole('button',{name:'Pay',exact:true})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Renew',exact:true})).toBeDisabled()
  await row.getByRole('button',{name:'Check with payment provider'}).click()
  await expect(row).toContainText('Please do not pay again.')
})

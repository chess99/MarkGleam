import {enabled} from '../src/product'
import {test,expect} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {fit,ensureAdmin,adminPassword} from './e2e'

test.skip(!enabled('support'), 'support 模块未启用')
test.beforeAll(async({request,baseURL})=>ensureAdmin(request,baseURL))

test('提交工单后切换语言和主题，刷新后设置保留',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  const data={name:'客户',email:'ticket@example.org',password:randomUUID()}
  expect((await page.request.post('/api/auth/register',{headers,data})).ok()).toBeTruthy()
  await page.goto('/zh/support')
  await page.locator('input[name="subject"]').fill('发票')
  await page.locator('textarea[name="body"]').first().fill('如何查看支付记录？')
  await page.getByRole('button',{name:'提交工单'}).click()
  await page.locator('summary').filter({hasText:'发票'}).click()
  await expect(page.getByText('如何查看支付记录？')).toBeVisible()
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await expect(page.getByRole('button',{name:'Open ticket'})).toBeVisible()
  await fit(page)
})

test('后台待处理工单跳转、筛选和正文检索',async({page,request,baseURL})=>{
  const headers={Origin:baseURL!}
  const email='queue@example.org'
  const signup=await request.post('/api/auth/register',{headers,data:{email,name:'分页成员',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const ticket=await request.post('/api/actions/ticket.open',{headers:{...headers,'Idempotency-Key':randomUUID()},
    data:{subject:'测试分页工单',body:'检索消息正文'}})
  expect(ticket.ok()).toBeTruthy()
  expect((await page.request.post('/api/auth/login',{headers,
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  await page.goto('/zh/admin')
  await expect(page.getByRole('list',{name:'每日注册和订单'}).getByRole('listitem')).toHaveCount(7)
  await page.getByRole('button',{name:/等待客服/}).click()
  await expect(page.getByRole('combobox',{name:'筛选状态'})).toHaveText('进行中')
  await page.getByRole('searchbox').fill('检索消息正文')
  const item=page.locator('summary').filter({hasText:email}).filter({hasText:'测试分页工单'})
  await expect(item).toHaveCount(1)
  await expect(page).toHaveURL(/\/zh\/admin\?[^#]*ticket\.list\.q=/)
  await item.click()
  const ticketCard=page.locator('details').filter({has:item}).first()
  await ticketCard.getByLabel('回复内容',{exact:true}).fill('已查阅')
  const responded=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/actions/ticket.reply')
  await ticketCard.getByRole('button',{name:'回复',exact:true}).click()
  expect((await responded).ok()).toBeTruthy()
  await page.getByRole('combobox',{name:'筛选状态'}).click()
  await page.getByRole('option',{name:'已回复',exact:true}).click()
  await expect(item.getByText('已回复',{exact:true})).toBeVisible()
})

test('长工单跨页后仍能读到首条和最新回复',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  expect((await page.request.post('/api/auth/register',{headers,
    data:{name:'提问者',email:'thread@example.org',password:randomUUID()}})).ok()).toBeTruthy()
  const send=async(op:string,data:object)=>{
    const response=await page.request.post('/api/actions/ticket.'+op,{
      headers:{...headers,'Idempotency-Key':randomUUID()},data})
    expect(response.ok()).toBeTruthy()
    return response.json()
  }
  const {id}=await send('open',{subject:'历史工单',body:'最初的问题'})
  for(let i=1;i<=51;i++)await send('reply',{id,body:'后续回复 '+i})
  await page.goto('/zh/support')
  await page.getByText('历史工单',{exact:false}).first().click()
  await expect(page.getByText('最初的问题')).toBeVisible()
  await expect(page.getByText('后续回复 51',{exact:true})).toBeVisible()
  for(let i=1;i<=20;i++)await send('open',{subject:'新问题 '+i,body:'还需确认'})
  await page.setViewportSize({width:375,height:810})
  await page.reload()
  await page.getByRole('navigation',{name:'我的工单'}).getByText('下一页').click()
  await page.locator('summary').filter({hasText:'历史工单'}).click()
  await expect(page.getByText('最初的问题')).toBeVisible()
  await expect(page.getByText('后续回复 51',{exact:true})).toBeVisible()
  await fit(page)
})

test('工单中的截图通过私有下载通道提供',async({page,baseURL})=>{
  const headers={Origin:baseURL!}, member='screenshot-'+randomUUID().slice(0,8)+'@example.org'
  expect((await page.request.post('/api/auth/register',{headers,data:{name:'成员',email:member,password:randomUUID()}})).ok()).toBeTruthy()
  const opened=await page.request.post('/api/actions/ticket.open',{headers:{...headers,'Idempotency-Key':randomUUID()},data:{subject:'截图工单',body:'See attached'}})
  expect(opened.ok()).toBeTruthy()
  await page.goto('/zh/support')
  await page.locator('summary').filter({hasText:'截图工单'}).click()
  await page.getByRole('button',{name:'私密附件'}).click()
  await page.getByLabel('添加截图',{exact:false}).setInputFiles({name:'issue.png',mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgZuP8DwABNAES0taIMwAAAABJRU5ErkJggg==','base64')})
  const link=page.getByRole('link',{name:/下载截图/})
  await expect(link).toBeVisible()
  const download=page.waitForEvent('download')
  await link.click()
  expect((await download).suggestedFilename()).toMatch(/^screenshot-[a-f0-9-]+\.png$/)
})

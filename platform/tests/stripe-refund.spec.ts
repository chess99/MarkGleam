import { test, expect } from '@playwright/test'
import { randomUUID, createHmac } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { enabled } from '../src/product'
import { createApi } from '../src/platform/api'
import { sqliteStore } from '../src/platform/local'
import { refundReads } from '../src/providers/fixtures'
import { fit } from './e2e'

test.skip(!enabled('billing'), 'requires billing')
for (const mobile of [false, true]) test('Stripe full refund via operator UI: ' + (mobile ? 'mobile Chinese dark' : 'desktop English light'), async ({ page,baseURL }) => {
  // 真正的浏览器按钮 → 已登录的生产模式 createApi → 临时 SQLite。只有 Stripe 网络边界返回合成数据。
  const origin = 'https://refund.invalid'
  const env = { BETTER_AUTH_SECRET:randomUUID()+randomUUID(), APP_URL: origin, STRIPE_SECRET_KEY:'fixture-only', STRIPE_WEBHOOK_SECRET:'local-hook', PAYMENT_TEST_MODE:'true' }
  const db = await sqliteStore(':memory:', 'production')
  const api = createApi(db,env)
  const post = (path:string,data:object,headers:Record<string,string>={}) => api(new Request(origin+'/api/'+path,
    { method:'POST', headers:{origin,'content-type':'application/json','idempotency-key':randomUUID(),...headers},body:JSON.stringify(data) }))
  let submitted=0, settled=false, orderId=''
  const original=globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url=String(input)
    if (new URL(url).origin !== 'https://api.stripe.com') throw Error('Unexpected non-fixture request')
    if (init?.method === 'POST' && url.endsWith('/checkout/sessions'))
      return Response.json({ id:'cs_1',url:'https://checkout.stripe.com/fixture' })
    if (init?.method === 'POST' && url.endsWith('/refunds')) {
      submitted++; if (mobile) throw new Error('Synthetic lost response')
      return Response.json({ id:'re_1', status:'pending' })
    }
    const reply=refundReads(url,orderId,900)
    if (!reply) throw Error('Unknown fixture path')
    if ('latest_charge' in reply && reply.latest_charge && !settled) Object.assign(reply.latest_charge,
      { refunded: submitted > 0 && !mobile, amount_refunded:submitted && !mobile ? 900 : 0 })
    if ('data' in reply && reply.data && !settled) {
      if (submitted && !mobile) reply.data[0].status='pending'; else reply.data=[]
    }
    return Response.json(reply)
  }
  try {
    const reg = async (email:string) => {
      const r=await post('auth/register',{ email,name:'Tester',password:randomUUID() })
      expect(r.status).toBe(200)
      return r.headers.get('set-cookie')!.split(';')[0]
    }
    const cookie=await reg('admin@example.invalid'), buyer=await reg('buyer@example.invalid')
    await db.atomic([{query:sql`UPDATE users SET verified=1,role='admin' WHERE email='admin@example.invalid'`,expected:1},
      {query:sql`UPDATE users SET verified=1 WHERE email='buyer@example.invalid'`,expected:1}])
    const res=await post('actions/billing.checkout',{planId:'spark'},{cookie:buyer})
    orderId=(await res.json()).orderId
    expect((await post('payments/stripe/session',{orderId},{cookie:buyer})).status).toBe(200)
    const event={type:'checkout.session.completed',livemode:false,data:{object:{
      id:'cs_1',payment_intent:'pi_1',client_reference_id:orderId,amount_total:900,currency:'usd',mode:'payment',payment_status:'paid' }}}
    const ts=Math.floor(Date.now()/1000)
    const sig=createHmac('sha256',env.STRIPE_WEBHOOK_SECRET).update(ts+'.'+JSON.stringify(event)).digest('hex')
    expect((await post('payments/stripe/webhook',event,{'stripe-signature':'t='+ts+',v1='+sig})).status).toBe(200)
    await page.route('**/api/**',async route=>{
      const req=route.request(), url=new URL(req.url()), body=req.postDataBuffer()
      const headers=await req.allHeaders()
      if (headers.origin===baseURL) headers.origin=origin
      headers.cookie=cookie // Production cookie stays in the in-process HTTPS fixture.
      const r=await api(new Request(origin+url.pathname+url.search,{method:req.method(),headers,body:body&&Uint8Array.from(body)}))
      await route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())})
    })
    await page.addInitScript(mobile=>{
      localStorage.setItem('theme', mobile ? 'dark' : 'light')
    },mobile)
    if (mobile) await page.setViewportSize({width:390,height:844})
    await page.goto((mobile ? '/zh' : '') + '/admin?section=orders')
    await page.getByRole('button',{name:'spark',exact:true}).click()
    const d=page.getByRole('dialog')
    const panel=d.getByRole('region',{name:mobile ? 'Stripe 全额退款':'Stripe full refund'})
    const check=panel.getByRole('button',{name:mobile ? '向 Stripe 核对':'Check with Stripe'})
    await expect(panel).toContainText(mobile ? '尚未向 Stripe 核对':'Not checked with Stripe')
    await check.click()
    const submit=panel.getByRole('button',{name:mobile ? /全额退回/ : /^Refund \$/})
    await expect(submit).toBeEnabled()
    await submit.click()
    const confirm=page.getByRole('alertdialog')
    await expect(confirm.getByRole('button',{name: mobile ? '取消' : 'Cancel'})).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(confirm).toBeHidden()
    expect(submitted).toBe(0)
    await submit.click()
    await confirm.getByRole('button',{name:mobile?'确认':'Confirm',exact:true}).click()
    await expect(panel).toContainText(mobile?'已保留请求，渠道结果未知':'Pending at Stripe')
    expect(submitted).toBe(1)
    await expect(submit).toHaveCount(0)
    if (mobile) {
      await expect(panel).toContainText('不要再次发起退款')
      await page.keyboard.press('Escape')
      await page.getByRole('button',{name:'spark',exact:true}).click()
      await expect(panel).toContainText('已保留请求，渠道结果未知')
      const reread=page.waitForResponse(r=>r.url().endsWith('/payments/stripe/refund') && r.request().postDataJSON().action==='check')
      await check.click()
      expect((await (await reread).json()).state).toBe('unknown')
      await expect(submit).toHaveCount(0)
      expect(submitted).toBe(1)
    }
    settled=true
    await check.click()
    await expect(panel).toContainText(mobile?'渠道已全额退款':'Full refund confirmed by Stripe')
    await expect(panel).toContainText(mobile?'积分收回 100':'Credits reversed 100')
    await expect(panel).toContainText('re_1'); expect(submitted).toBe(1)
    await fit(page)
  } finally { await page.unrouteAll({behavior:'wait'}); globalThis.fetch=original; await db.close() }
})

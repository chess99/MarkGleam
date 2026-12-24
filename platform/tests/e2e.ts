import {siteCookieName} from '../src/contracts/site-origin.ts'
import {expect,request as playwrightRequest,type APIRequestContext,type BrowserContext,type FullConfig,type Page} from '@playwright/test'
import {randomUUID} from 'node:crypto'

export const adminPassword=process.env.TENON_E2E_ADMIN_PASS ??= 'Tenon-E2E-Operator-Pass-2026!'

export default async function prepareOperator(config:FullConfig) {
  const baseURL=config.projects[0]?.use.baseURL
  if(!baseURL || new URL(baseURL).hostname!=='127.0.0.1') throw Error('Browser tests require a local sandbox')
  const request=await playwrightRequest.newContext({baseURL})
  try {
    const state=await request.get('/api/state')
    expect(state.ok()).toBeTruthy()
    expect((await state.json()).sandbox).toBe(true)
    await ensureAdmin(request,baseURL)
    const cookie=(await request.storageState()).cookies.find(item=>item.name===siteCookieName(new URL(baseURL!),'better-auth.session_token'))
    expect(cookie).toBeTruthy()
    // One real sandbox sign-in per run; reuse it for fixture setup, not for login coverage.
    process.env.TENON_E2E_OPERATOR_SESSION=JSON.stringify({baseURL,cookie})
  } finally { await request.dispose() }
}

export async function ensureAdmin(request:APIRequestContext,baseURL:string|undefined,context?:BrowserContext) {
  const saved=process.env.TENON_E2E_OPERATOR_SESSION
  if(saved) {
    const {baseURL:origin,cookie}=JSON.parse(saved)
    if(origin===baseURL && cookie?.name===siteCookieName(new URL(baseURL!),'better-auth.session_token')) {
      if(!context) return
      await context.addCookies([cookie])
      const state=await request.get('/api/state')
      if(state.ok() && (await state.json()).user?.role==='admin') return
      // The application limits concurrent sessions; a long suite can evict setup's cookie.
      // Recover via normal sign-in and do not weaken the server-side session policy.
      const fresh=await request.post('/api/auth/login',{headers:{Origin:baseURL!},
        data:{email:'operator@example.org',password:adminPassword}})
      expect(fresh.ok(),'operator fixture sign-in after session eviction (HTTP '+fresh.status()+')').toBeTruthy()
      expect((await fresh.json()).user?.role).toBe('admin')
      const current=(await context.cookies([baseURL!])).find(item=>item.name===siteCookieName(new URL(baseURL!),'better-auth.session_token'))
      expect(current,'renewed operator cookie').toBeTruthy()
      process.env.TENON_E2E_OPERATOR_SESSION=JSON.stringify({baseURL,cookie:current})
      return
    }
  }
  const headers={Origin:baseURL!}
  const data={email:'operator@example.org',password:adminPassword,name:'编辑'}
  const signup=await request.post('/api/auth/register',{headers,data})
  const session=signup.status()===409 ? await request.post('/api/auth/login',{headers,data}) : signup
  expect(session.ok()).toBeTruthy()
  expect((await session.json()).user.role).toBe('admin')
}

export async function fit(page:Page) {
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow, page.url()).toBeLessThanOrEqual(1)
}

export async function historySandbox(page:Page,baseURL:string|undefined,verifyEmail=false) {
  // 大批量建历史数据使用独立沙盒，避免与其他浏览器场景共享同一地址的限流窗口。
  const {sqliteStore}=await import('../src/platform/local.ts')
  const {createApi}=await import('../src/platform/api.ts')
  const db=await sqliteStore(':memory:')
  const api=createApi(db,{TENON_SANDBOX:'true'})
  page.once('close',()=>db.close())
  await page.route('**/api/**',async route=>{
    const req=route.request()
    const body=req.postDataBuffer()
    const response=await api(new Request(req.url(),{
      method:req.method(),headers:await req.allHeaders(),body:body && Uint8Array.from(body),
    }))
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())})
  })
  const post=(path:string,data:object,cookie='')=>api(new Request(baseURL+'/api/'+path,{
    method:'POST',headers:{origin:baseURL!,cookie,'content-type':'application/json','Idempotency-Key':randomUUID()},
    body:JSON.stringify(data),
  }))
  const signup=await post('auth/register',{name:'读者',email:'history@example.org',password:randomUUID()})
  expect(signup.status).toBe(200)
  const cookie=signup.headers.get('set-cookie')!.split(';')[0]
  if (verifyEmail) {
    const url=new URL((await signup.json()).previewUrl,baseURL)
    expect((await post('auth/verify',{token:url.searchParams.get('token')},cookie)).status).toBe(200)
  }
  const [name,value]=cookie.split('=')
  await page.context().addCookies([{name,value,url:baseURL!,httpOnly:true}])
  const action=async(name:string,data:object)=>{
    const res=await post('actions/'+name,data,cookie)
    expect(res.status,name).toBe(200)
    return res.json()
  }
  return action
}

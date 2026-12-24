import {test,expect} from '@playwright/test'
import {ensureAdmin,fit} from './e2e'
import type {SiteEditor} from '../src/contracts/site-presentation'
test('visitor appearance, route visibility, granular consent and withdrawal are enforced in the real browser',async({page,browser,baseURL})=>{
  test.setTimeout(90000)
  await ensureAdmin(page.request,baseURL,page.context());const headers={Origin:baseURL!}
  if(!(await(await page.request.get('/api/state')).json()).user.verified){
    const {previewUrl}=await(await page.request.post('/api/auth/resend',{headers,data:{}})).json()
    expect((await page.request.post('/api/auth/verify',{headers,data:{token:new URL(previewUrl,baseURL).searchParams.get('token')}})).ok()).toBeTruthy()
  }
  const endpoint='/api/admin/site-presentation', original:SiteEditor=await(await page.request.get(endpoint)).json()
  const guest=await browser.newContext({baseURL,colorScheme:'dark',viewport:{width:1440,height:960}})
  const hits:{url:string;body:string}[]=[]
  await guest.route('**/*',r=>{
    if(new URL(r.request().url()).origin===baseURL) return r.continue()
    hits.push({url:r.request().url(),body:r.request().postData()??''})
    return r.fulfill({status:200,contentType:r.request().resourceType()==='script'?'application/javascript':'text/plain',body:'',headers:{'Access-Control-Allow-Origin':'*'}})
  })
  const g=await guest.newPage()
  const patch=async(values:SiteEditor['values'])=>{
    const revision=(await(await page.request.get(endpoint)).json()).revision
    expect((await page.request.post(endpoint,{headers,data:{revision,values}})).ok()).toBeTruthy()
  }
  const values={...original.values,defaultTheme:'system' as const,palette:'forest' as const,font:'editorial' as const,textScale:'large' as const,navigation:'side' as const,
    journalVisible:false,chatVisible:false,ga4Id:'G-SAMPLE123',clarityId:'fixture123',plausibleDomain:'site.example.org',plausibleOrigin:'https://stats.example.org',adsenseId:'ca-pub-1234567890123456',adsCmpId:'123',crispId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',tawkPath:'123456789012345678901234/default'}
  try {
    await patch(values)
    expect((await(await guest.request.get('/ads.txt')).text()).trim()).toBe('google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0')
    expect((await guest.request.get('/blog')).status()).toBe(404)
    expect((await guest.request.get('/zh/chat')).status()).toBe(404)
    const html=await(await guest.request.get('/welcome')).text()
    expect(html).toContain('data-palette="forest"'); expect(html).toContain('data-layout="side"')
    await g.goto('/welcome?utm_source=fixture')
    await expect(g.locator('html')).toHaveAttribute('data-theme','dark')
    await g.emulateMedia({colorScheme:'light'});await expect(g.locator('html')).toHaveAttribute('data-theme','light')
    await expect(g.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Blog'})).toHaveCount(0)
    await fit(g);await g.setViewportSize({width:375,height:812});await fit(g)
    await g.getByRole('button',{name:'Reject all'}).click()
    await g.reload();await expect(g.getByRole('complementary',{name:'Optional cookies'})).toHaveCount(0)
    expect(hits).toEqual([])
    await g.getByRole('button',{name:'Privacy settings',exact:true}).click()
    await g.getByRole('checkbox',{name:/Plausible/}).check()
    await g.getByRole('button',{name:'Save choices'}).click()
    await expect.poll(()=>hits.filter(h=>h.url==='https://stats.example.org/api/event').length).toBe(1)
    expect(hits[0].body).not.toContain('utm_source')
    await g.getByRole('button',{name:'Privacy settings',exact:true}).click()
    await g.getByRole('button',{name:'Disable all'}).click()
    await g.goto('/welcome')
    await expect(g.getByRole('button',{name:'Privacy settings',exact:true})).toBeVisible()
    const prior=hits.length
    await g.getByRole('button',{name:'Privacy settings',exact:true}).click()
    await g.getByRole('checkbox',{name:/Google Analytics 4/}).check()
    await g.getByRole('checkbox',{name:/Google AdSense/}).check()
    await g.getByRole('button',{name:'Save choices'}).click()
    await expect.poll(()=>hits.some(h=>h.url.includes('googletagmanager.com'))).toBeTruthy()
    expect(hits.filter(h=>h.url.includes('googlesyndication.com') || h.url.includes('clarity.ms') || h.url.includes('crisp.chat'))).toEqual([])
    // Marketing SDKs must be gone before rendering the sign-in form.
    await g.getByRole('link',{name:'Log in',exact:true}).first().click()
    await expect(g).toHaveURL(/\/login\?callbackUrl=%2Fwelcome$/)
    expect(await g.evaluate(()=>typeof (window as Window & {gtag?:unknown}).gtag)).toBe('undefined')
    expect(hits.length).toBe(prior+1)
    await g.getByRole('button',{name:'Privacy settings',exact:true}).click()
    await g.getByRole('button',{name:'Disable all'}).click()
    await g.goto('/welcome')
    expect(hits.length).toBe(prior+1)
    // A changed service identity is a new consent decision, never an inherited grant.
    await patch({...values,ga4Id:'G-NEW12345'})
    await g.reload();await expect(g.getByRole('button',{name:'Reject all'})).toBeVisible()
    // A synthetic TCF decision substitutes for a certified publisher CMP. No vendor network is contacted.
    await guest.addInitScript(()=>{
      Object.assign(window,{__tcfapi:(cmd:string,_version:number,cb:(v:unknown,ok:boolean)=>void)=>{
        if(cmd==='addEventListener') cb({gdprApplies:true,cmpStatus:'loaded',eventStatus:'useractioncomplete',cmpId:123,listenerId:2,tcString:'fixture-only',
          purpose:{consents:{1:true,2:true,3:true,4:true}},vendor:{consents:{755:true}}},true)
      }})
    })
    await g.goto('/welcome')
    await g.getByRole('button',{name:'Choose services'}).click()
    for(const p of [/Google AdSense/,/Microsoft Clarity/,/Crisp/,/Tawk.to/]) await g.getByRole('checkbox',{name:p}).check()
    await g.getByRole('button',{name:'Save choices'}).click()
    await expect.poll(()=>hits.some(h=>h.url.includes('googlesyndication.com'))).toBeTruthy()
    await expect.poll(()=>hits.some(h=>h.url.includes('clarity.ms'))).toBeTruthy()
    await expect(g.getByRole('link',{name:/Open chat · Tawk/})).toHaveAttribute('href','https://tawk.to/chat/'+values.tawkPath)
    expect(hits.some(h=>h.url.includes('crisp.chat')||h.url.includes('tawk.to'))).toBeFalsy()
    await g.getByRole('button',{name:'Live chat · Crisp'}).click()
    await expect(g.locator('iframe[title="Crisp"]')).toBeVisible()
    await expect.poll(()=>hits.some(h=>h.url.includes('crisp.chat'))).toBeTruthy()
    await g.getByRole('button',{name:'Close and revoke chat access'}).click()
    await g.waitForLoadState('domcontentloaded')
    await expect(g.locator('iframe[title="Crisp"]')).toHaveCount(0)
    // Withdraw from another tab; retained global SDKs must leave the document.
    const other=await guest.newPage();await other.goto('/privacy')
    await other.getByRole('button',{name:'Privacy settings',exact:true}).click()
    await Promise.all([g.waitForNavigation({waitUntil:'domcontentloaded'}),other.getByRole('button',{name:'Disable all'}).click()])
    await expect(g.getByRole('button',{name:'Privacy settings',exact:true})).toBeVisible()
    await expect.poll(()=>g.evaluate(()=>typeof window.clarity)).toBe('undefined')
    await other.close()
  } finally {await patch(original.values);await guest.close()}
})

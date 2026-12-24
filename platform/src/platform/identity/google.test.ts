import {sql} from 'drizzle-orm'
import assert from 'node:assert/strict'
import { googleFixture } from '../../../tests/google-identity.ts'
import { test } from 'node:test'
import { fixture, identityTestConfig, origin, person } from '../fixtures.ts'

test('Google One Tap 仅显式启用，绑定浏览器一次性挑战，官方插件验证模拟签名和受众', async t=>{
  const client='test-local-client', google=googleFixture(client,person.email)
  const {db,execute}=await fixture({...identityTestConfig,GOOGLE_CLIENT_ID:client,GOOGLE_CLIENT_SECRET:'private-test-only',GOOGLE_ONE_TAP:'true',EMAIL_FROM:'Site <test@example.org>',RESEND_API_KEY:'synthetic-key-only'})
  t.after(()=>db.close())
  const targets:string[]=[], recovery:URL[]=[]
  t.mock.method(globalThis,'fetch',async (url:RequestInfo | URL,init?:RequestInit)=>{
    const r=new Request(url,init); targets.push(r.url)
    if (r.url==='https://api.resend.com/emails') {
      recovery.push(new URL((await r.json() as {text:string}).text.split('\n')[1]))
      return new Response(null,{status:202})
    }
    assert.equal(r.url,'https://www.googleapis.com/oauth2/v3/certs')
    return Response.json({keys:[google.key]})
  })
  const s=await (await execute('state')).json()
  assert.equal(s.googleOneTapClient,client)
  assert.deepEqual(s.oauth,['google'])
  assert.equal(s.account,undefined)
  assert.equal(s.accountMail,'configured')
  const unverified=await execute('auth/one-tap/challenge',{})
  const browser=unverified.headers.getSetCookie()[0].split(';')[0], {nonce:challenge}=await unverified.json()
  const declined=await execute('auth/one-tap',{idToken:google.issue(challenge,false)},{cookie:browser})
  assert.equal(declined.status,403)
  assert.deepEqual(await db.unit(t=>t.rows(sql`SELECT id FROM users`)),[])
  const start=await execute('auth/one-tap/challenge',{})
  assert.equal(start.status,200)
  const cookie=start.headers.getSetCookie()[0].split(';')[0], {nonce}=await start.json()
  const idToken=google.issue(nonce)
  assert.equal((await execute('auth/one-tap',{idToken})).status,401)
  const r=await execute('auth/one-tap',{idToken},{cookie})
  assert.equal(r.status,200,await r.clone().text())
  const body=await r.json()
  assert.equal(body.user.email,person.email);assert.equal(body.user.verified,true)
  assert.equal(body.token,undefined);assert.equal(body.user.idToken,undefined)
  assert.ok(r.headers.getSetCookie().some(h=>h.includes('better-auth.session_token=')))
  assert.equal((await execute('auth/one-tap',{idToken},{cookie})).status,401)
  assert.ok(targets.length>0)
  const [stored]=await db.unit(t=>t.rows(sql`SELECT access_token,refresh_token,id_token FROM identity_accounts WHERE provider_id='google'`))
  assert.ok(stored && Object.values(stored).every(x=>x===null))
  const session=r.headers.getSetCookie().find(h=>h.includes('better-auth.session_token='))!.split(';')[0]
  assert.deepEqual((await (await execute('state',undefined,{cookie:session})).json()).account,{hasPassword:false,providers:['google']})
  const forgot=await execute('auth/forgot',{email:person.email})
  assert.equal(forgot.status,200);assert.equal((await forgot.json()).previewUrl,undefined)
  assert.equal(recovery.length,1)
  const reset={token:recovery[0].searchParams.get('token'),password:crypto.randomUUID()}
  assert.equal((await execute('auth/reset',reset)).status,200)
  assert.equal((await execute('auth/reset',reset)).status,400)
  assert.equal((await (await execute('state',undefined,{cookie:session})).json()).user,null)
  const login=await execute('auth/login',{email:person.email,password:reset.password})
  assert.equal(login.status,200);assert.equal((await login.json()).user.id,body.user.id)
  const renewed=login.headers.getSetCookie().find(h=>h.includes('better-auth.session_token='))!.split(';')[0]
  assert.deepEqual((await (await execute('state',undefined,{cookie:renewed})).json()).account,{hasPassword:true,providers:['google']})
})

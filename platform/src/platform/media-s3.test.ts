import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encode as jpeg } from 'jpeg-js'
import { encode as webp } from '@stacksjs/ts-webp'
import { configuredFiles } from './media-s3.ts'
import { png,imageLimit } from './media-files.ts'
import { createApi } from './api.ts'
import { fixture,identityTestConfig,other,origin } from './fixtures.ts'
import { localFiles } from './media-files.node.ts'
import { mkdtemp,rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const pixels={width:2,height:2,data:Buffer.from([255,0,0,255,0,255,0,255,0,0,255,255,0,0,0,255])}
const jpg=Uint8Array.from(jpeg(pixels).data), wp=Uint8Array.from(webp(pixels))
const normalized=(type:string,bytes:Uint8Array<ArrayBuffer>)=>png(new Request('https://local.invalid/',{method:'POST',headers:{'Content-Type':type},body:bytes}))
test('JPEG and WebP pass a bounded decode and become clean static PNG',async()=>{
  for(const [type,data] of [['image/jpeg',jpg],['image/webp',wp]] as const){
    const encoded=await normalized(type,data);assert.deepEqual(encoded.subarray(0,8),Uint8Array.of(137,80,78,71,13,10,26,10))
    assert.deepEqual(await normalized('image/png',encoded),encoded)
    await assert.rejects(normalized(type,data.slice(0,-5)))
  }
  await assert.rejects(normalized('image/svg+xml',new TextEncoder().encode('<svg/>')))
  await assert.rejects(normalized('image/jpeg',wp))
  await assert.rejects(normalized('image/png',new Uint8Array(imageLimit+1)))
})
test('S3 signs only private per-environment keys and checks object results',async t=>{
  const env={MEDIA_S3_ENDPOINT:'https://store.invalid',MEDIA_S3_REGION:'us-east-1',MEDIA_S3_ACCESS_KEY_ID:'fixture',MEDIA_S3_SECRET_ACCESS_KEY:'fixture',
    MEDIA_S3_PUBLIC_BUCKET:'articles',MEDIA_S3_PRIVATE_BUCKET:'support'}
  const files=configuredFiles(env,'sandbox',{}),id=crypto.randomUUID(),called:string[]=[]
  const record=new Map<string,ArrayBuffer>()
  t.mock.method(globalThis,'fetch',async(req:Request,opts:RequestInit)=>{
    called.push(req.method+' '+req.url);assert.equal(opts.redirect,'error');assert.match(req.headers.get('Authorization')!,/^AWS4-HMAC-SHA256 /)
    if(req.method==='PUT'){assert.equal(req.headers.get('If-None-Match'),'*');record.set(req.url,await req.arrayBuffer());return new Response(null,{status:200})}
    return record.has(req.url)?new Response(record.get(req.url)):new Response(null,{status:404})
  })
  for(const store of [files.blog!,files.tickets!,files.avatars!]){assert.equal(await store.get(id),null);await store.put(id,jpg);assert.deepEqual(new Uint8Array((await store.get(id))!),jpg)}
  assert(called.some(x=>x.includes('/articles/sandbox/journal/'))&&called.some(x=>x.includes('/support/sandbox/tickets/'))&&called.some(x=>x.includes('/support/sandbox/avatars/')))
  assert.throws(()=>configuredFiles({...env,MEDIA_S3_PRIVATE_BUCKET:'articles'},'sandbox',{}))
  await assert.rejects(files.tickets!.get('../x'))
})
test('avatar is browser-owned; replacing invalidates the prior URL and restores signed-in state',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tenon-avatar-')),env={...identityTestConfig,TENON_SANDBOX:'true'}
  const f=await fixture(env);t.after(async()=>{await f.db.close();await rm(dir,{recursive:true,force:true})})
  const a=await f.register(),b=await f.register(other),h=createApi(f.db,env,{files:localFiles(dir,'sandbox')})
  const base='/api/account/avatar',call=(path:string,cookie:string,data?:Uint8Array<ArrayBuffer>,from=origin)=>h(new Request(origin+path,{method:data?'POST':'GET',headers:{cookie,origin:from,'Content-Type':'image/jpeg'},body:data}))
  assert.equal((await call(base,a.headers.cookie,jpg,'https://other.invalid')).status,403)
  const first=await call(base,a.headers.cookie,jpg);assert.equal(first.status,201)
  const id=(await first.json()).id
  assert.equal((await (await call('/api/state',a.headers.cookie)).json()).user.avatarId,id)
  const own=await call(base+'/'+id,a.headers.cookie);assert.equal(own.status,200);assert.equal(own.headers.get('Content-Type'),'image/png')
  assert.equal((await call(base+'/'+id,b.headers.cookie)).status,404);assert.equal((await call(base+'/'+id,'')).status,401)
  assert.equal((await call(base,a.headers.cookie,jpg)).status,201)
  assert.equal((await call(base+'/'+id,a.headers.cookie)).status,404)
})

// Run with: node --import tsx --test tests/mcp-transports.mjs
// Official client over loopback HTTP and over a genuine child-process stdio connection.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import {sql} from 'drizzle-orm'
import {clientConfig} from '../src/contracts/mcp-client.mjs'
import {spawn} from 'node:child_process'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { createApi } from '../src/platform/api.ts'
import { enabled } from '../src/product.ts'
import { fixture, other, read } from '../src/platform/fixtures.ts'

test('HTTP/stdio: one service account, current scopes, previews, human approval, CAS rotation and revocation',{skip: !enabled('agents') || !enabled('content')}, async t=>{
  const {register,execute,store,db} = await fixture()
  t.after(()=>db.close())
  const admin=await register(), member=await register(other)
  const profile={name:'Scheduled publishing',scopes:['post.publish','site.health'],expiresInDays:2}
  const action=(name,input,headers)=>execute('actions/'+name,input,headers)
  assert.equal((await action('serviceAccount.create',profile,admin.headers)).status,403)
  const verify=new URL(admin.previewUrl,'https://localhost')
  assert.equal((await execute('auth/verify',{token:verify.searchParams.get('token')},admin.headers)).status,200)
  assert.equal((await action('serviceAccount.create',profile,member.headers)).status,403)
  assert.equal((await action('serviceAccount.create',{...profile,scopes:['billing.refund']},admin.headers)).status,400)
  for (const scope of ['billing.creditLedger','billing.subscriptions','billing.signupCohorts']) {
    assert.equal((await action('serviceAccount.create',{...profile,scopes:[scope]},admin.headers)).status,400)
  }
  const h={...admin.headers,'idempotency-key':'new-scheduler'}
  const service=await (await action('serviceAccount.create',profile,h)).json()
  assert.equal(service.credentialVersion,1)
  assert.deepEqual(await (await action('serviceAccount.create',profile,h)).json(),{id:service.id,credentialVersion:1})
  const lookup=async()=> (await (await action('my.agents',{},admin.headers)).json()).items.find(k=>k.id===service.id)
  const firstKey=await lookup()
  assert(firstKey.serviceAccountId && firstKey.serviceAccountId!==service.id)
  assert.equal(firstKey.keyPrefix,service.token.slice(0,13)); assert.equal(firstKey.lastUsedAt,undefined)
  const creds=token=>({authorization:'Bearer '+token})
  assert.equal((await action('serviceAccount.rotate', {id:service.id,credentialVersion:1},creds(service.token))).status,403)

  const handle=createApi(db,{TENON_SANDBOX:'true'})
  let origin
  const http=createServer(async(req,res)=>{
    try{
      const chunks=[]
      for await (const chunk of req) chunks.push(chunk)
      const response=await handle(new Request(origin+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}))
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()))
    }catch{res.writeHead(500);res.end()}
  }).listen(0,'127.0.0.1')
  await once(http,'listening');origin='http://127.0.0.1:'+http.address().port
  t.after(async()=>{http.closeAllConnections();await new Promise(resolve=>http.close(resolve))})
  const tmp=await mkdtemp(join(tmpdir(),'tenon-ops-profiles-'));t.after(()=>rm(tmp,{recursive:true,force:true}))
  const profiles=join(tmp,'profiles.json')
  await writeFile(profiles,JSON.stringify({stage:{origin,tokenEnv:'TENONBOX_TOKEN_STAGE'},ro:{origin,tokenEnv:'TENONBOX_TOKEN_OTHER'}}))
  async function cli(alias,args,body={}) {
    const p=spawn(process.execPath,['cli/site-ops.mjs',profiles,alias,...args],{windowsHide:true,
      env:{...process.env,TENONBOX_TOKEN_STAGE:service.token,TENONBOX_TOKEN_OTHER:'invalid-test-only'}})
    let out='',err='';p.stdout.on('data',b=>out+=b);p.stderr.on('data',b=>err+=b)
    p.stdin.end(JSON.stringify(body));const [code]=await once(p,'close')
    assert(!out.includes(service.token)&&!err.includes(service.token))
    return {code,out,err}
  }
  assert.equal((await cli('ro',['list'])).code,1)
  assert.equal((await cli('stage',['list'])).code,0)
  const preview=await cli('stage',['call','post.publish'],{slug:'cli-preview',title:'CLI',body:'Preview'})
  assert.equal(preview.code,0);assert.equal(JSON.parse(preview.out).result.preview,true)
  for(const editor of ['claude','cursor','codex']){
    const cfg=await cli('stage',['config',editor]);assert.equal(cfg.code,0);assert(cfg.out.includes('TENONBOX_TOKEN_STAGE'))
    if(editor==='codex')assert(cfg.out.includes('[mcp_servers.stage]'));else assert(JSON.parse(cfg.out).mcpServers.stage.url.endsWith('/api/mcp'))
  }
  assert.throws(()=>clientConfig('codex','https://wrong.invalid/private'))
  assert((await lookup()).lastUsedAt>=firstKey.createdAt)
  const live=new Client({name:'tenon-http-check',version:'1'})
  await live.connect(new StreamableHTTPClientTransport(new URL(origin+'/api/mcp'),{requestInit:{headers:creds(service.token)}}))
  t.after(()=>live.close())
  assert.deepEqual((await live.listTools()).tools.map(v=>v.name),profile.scopes)
  const guides=(await live.listResources()).resources
  assert.equal(guides.length,1)
  const doc=(await live.readResource({uri:guides[0].uri})).contents[0].text
  assert.equal(doc,await (await fetch(origin+'/api/agents/SKILL.md')).text())
  assert.match(doc,/X-Preview/);assert(!doc.includes(service.token))
  const post={title:'First',body:'Verified',slug:'first'}
  const tool=(client,slug,meta={})=>client.callTool({name:'post.publish',arguments:{...post,slug},_meta:meta})
  assert.equal((await tool(live,'first',{preview:true})).structuredContent.preview,true)
  assert.equal((await read(store)).approvals.length,0)
  const headerCall = async (headers,args) => {
    const res = await fetch(origin+'/api/mcp',{method:'POST',
      headers:{...creds(service.token),'content-type':'application/json',accept:'application/json, text/event-stream',...headers},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'post.publish',arguments:{...post,...args}}})})
    assert.equal(res.status,200)
    return (await res.json()).result
  }
  assert.equal((await headerCall({'x-preview':'true','idempotency-key':'header-test'},{preview:false})).structuredContent.preview,true)
  assert.equal((await headerCall({'idempotency-key':'header-test'},{idempotencyKey:'different'})).isError,true)
  assert.equal((await read(store)).approvals.length,0)

  const stdio=new Client({name:'tenon-stdio-check',version:'1'})
  await stdio.connect(new StdioClientTransport({command:process.execPath,args:['cli/mcp-stdio.mjs'],
    env:{TENONBOX_SITE:origin,TENONBOX_TOKEN:service.token},stderr:'pipe'}))
  t.after(()=>stdio.close())
  assert.deepEqual((await stdio.listTools()).tools.map(v=>v.name),profile.scopes)
  for (const client of [live,stdio]) {
    const tools=(await client.listTools()).tools
    const write=tools.find(t=>t.name==='post.publish'),readTool=tools.find(t=>t.name==='site.health')
    assert(write.inputSchema.required.includes('idempotencyKey'))
    assert.equal(write.inputSchema.properties.preview.type,'boolean')
    assert.equal(readTool.inputSchema.properties.idempotencyKey,undefined)
    assert.equal(readTool.annotations.openWorldHint,false)
    assert.equal(write.annotations.idempotentHint,true)
    const ins=client.getInstructions();assert(ins.includes('TenonBox') && ins.includes(origin))
    const argCall=(args,meta={})=>client.callTool({name:'post.publish',arguments:{...post,...args},_meta:meta})
    assert.equal((await argCall({preview:true,idempotencyKey:'post-1'})).structuredContent.preview,true)
    assert.equal((await argCall({idempotencyKey:'post-1'},{idempotencyKey:'different'})).isError,true)
    assert.equal((await argCall({})).isError,true)
    assert.equal((await read(store)).approvals.length,0)
  }
  assert.equal((await tool(stdio,'first',{preview:true})).structuredContent.preview,true)
  assert.equal((await stdio.callTool({name:'site.health',arguments:{}})).isError,undefined)
  const {approvalId}= (await stdio.callTool({name:'post.publish',arguments:{...post,idempotencyKey:'post-1'}})).structuredContent
  assert(approvalId)
  assert.equal((await tool(live,'first',{idempotencyKey:'post-1'})).structuredContent.approvalId,approvalId)
  assert.equal((await read(store)).domain.posts.length,0)
  assert.equal((await action('approval.decide',{id:approvalId,approve:true},creds(service.token))).status,403)
  assert.equal((await action('approval.decide',{id:approvalId,approve:true},admin.headers)).status,200)
  assert.equal((await read(store)).domain.posts.length,1)
  const [executed]=await db.unit(u=>u.rows(sql`SELECT status,target_id,duration_ms FROM audit_logs WHERE operation='post.publish' AND status='approved' AND agent_id=${firstKey.serviceAccountId}`))
  assert.equal(executed.status,'approved');assert(executed.target_id);assert(executed.duration_ms!==null && Number(executed.duration_ms)>=0)
  const stale=(await tool(live,'second',{idempotencyKey:'post-2'})).structuredContent.approvalId
  const rotate={id:service.id,credentialVersion:1}, rh={...admin.headers,'idempotency-key':'rotate-once'}
  assert.equal((await action('serviceAccount.rotate',rotate,member.headers)).status,403)
  const rotated=await (await action('serviceAccount.rotate',rotate,rh)).json()
  const rotatedKey=await lookup();assert.equal(rotatedKey.serviceAccountId,firstKey.serviceAccountId)
  assert.equal(rotatedKey.keyPrefix,rotated.token.slice(0,13));assert.notEqual(rotatedKey.keyPrefix,firstKey.keyPrefix)
  assert.equal(rotatedKey.lastUsedAt,undefined)
  const audit=await db.unit(u=>u.rows(sql`SELECT * FROM audit_logs WHERE operation='request.post.publish' AND target_id=${approvalId}`))
  assert.equal(audit.length,1);assert.equal(audit[0].agent_id,firstKey.serviceAccountId);assert.equal(audit[0].status,'pending');assert(Number(audit[0].duration_ms)>=0)
  assert.equal(rotated.id,service.id);assert.equal(rotated.credentialVersion,2)
  assert(rotated.token && rotated.token!==service.token)
  assert.deepEqual(await (await action('serviceAccount.rotate',rotate,rh)).json(),{id:service.id,credentialVersion:2})
  assert.equal((await action('serviceAccount.rotate',rotate,admin.headers)).status,409)
  assert.equal((await action('site.health',{},creds(service.token))).status,401)
  assert.equal((await action('site.health',{},creds(rotated.token))).status,200)
  assert.equal((await action('approval.decide',{id:stale,approve:true},admin.headers)).status,409)
  assert.equal((await read(store)).approvals.find(a=>a.id===stale).status,'rejected')
  const blocked=await stdio.callTool({name:'site.health',arguments:{}}).catch(()=>undefined)
  assert(!blocked || blocked.isError)
  assert.equal((await action('agent.revoke',{id:rotated.id},admin.headers)).status,200)
  assert.equal((await action('site.health',{},creds(rotated.token))).status,401)
  assert.equal((await read(store)).domain.posts.length,1)
  // A pre-principal credential cannot act or fulfil an outstanding approval until rotated.
  const legacy=await (await action('serviceAccount.create',{...profile,name:'Legacy fixture'},admin.headers)).json()
  const pending=await (await action('post.publish',{...post,slug:'legacy-fixture'},{...creds(legacy.token),'idempotency-key':'old-approval'})).json()
  assert(pending.approvalId)
  await db.atomic([{query:sql`UPDATE agent_tokens SET service_account_id=NULL WHERE id=${legacy.id}`,expected:1}])
  assert.equal((await action('site.health',{},creds(legacy.token))).status,401)
  assert.equal((await action('approval.decide',{id:pending.approvalId,approve:true},admin.headers)).status,403)
  const replaced=await (await action('serviceAccount.rotate',{id:legacy.id,credentialVersion:1},admin.headers)).json()
  assert.equal((await action('site.health',{},creds(replaced.token))).status,200)
  assert.equal((await read(store)).approvals.find(v=>v.id===pending.approvalId).status,'rejected')
})

// Opt in after building the Worker. Default tests do not use an old/unbuilt artifact.
test('built workerd/D1: official HTTP client, durable rotated service credential and human approval',
  {skip:process.env.TENON_MCP_WORKER !== '1' || !enabled('agents') || !enabled('content')}, async t=>{
    const {createRequire}=await import('node:module')
    const {readdirSync,readFileSync}=await import('node:fs')
    const {join,resolve}=await import('node:path')
    const {Miniflare,convertV4MiniflareOptions}=createRequire(import.meta.resolve('wrangler'))('miniflare')
    const dir=resolve('.output-worker/server')
    const config=JSON.parse(readFileSync(join(dir,'wrangler.json'),'utf8'))
    const modules=[config.main,...readdirSync(dir,{recursive:true}).filter(s=>!s.startsWith('.')&&s.endsWith('.mjs')&&s!==config.main)].map(s=>({
      type:'ESModule',path:join(dir,s),contents:readFileSync(join(dir,s),'utf8')}))
    const outbound=[],appOrigin='http://localhost'
    const mf=new Miniflare(convertV4MiniflareOptions({modulesRoot:dir,modules,host:'127.0.0.1',cf:false,
      compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
      bindings:{TENON_SANDBOX:'true',APP_URL:appOrigin},d1Databases:{DB:'mcp-acceptance'},
      outboundService(){outbound.push('unexpected external fetch');return new Response(null,{status:503})}}))
    t.after(()=>mf.dispose())
    const origin=(await mf.ready).origin
    const post=(path,data,headers={})=>fetch(origin+'/api/'+path,{method:'POST',redirect:'error',body:JSON.stringify(data),
      headers:{'content-type':'application/json',origin:appOrigin,'idempotency-key':crypto.randomUUID(),...headers}})
    const ok=async res=>{const data=await res.json();assert.equal(res.status,200,data.error);return data}
    const signup=await post('auth/register',{email:'mcp-worker@example.invalid',name:'Operator',password:'worker-test-only-accepted'})
    const cookie=signup.headers.get('set-cookie')?.split(';')[0];assert(cookie)
    const info=await ok(signup)
    await ok(await post('auth/verify',{token:new URL(info.previewUrl,appOrigin).searchParams.get('token')},{cookie}))
    const service=await ok(await post('actions/serviceAccount.create',{name:'worker job',scopes:['post.publish','site.health']},{cookie}))
    const authorization='Bearer '+service.token
    const client=new Client({name:'workerd-check',version:'1'})
    await client.connect(new StreamableHTTPClientTransport(new URL(origin+'/api/mcp'),{requestInit:{headers:{authorization}}}))
    t.after(()=>client.close())
    assert.deepEqual((await client.listTools()).tools.map(v=>v.name),['post.publish','site.health'])
    const write=meta=>client.callTool({name:'post.publish',arguments:{slug:'local-worker',title:'Local worker',body:'Offline'},_meta:meta})
    assert.equal((await write({preview:true})).structuredContent.preview,true)
    const receipt=(await write({idempotencyKey:'test-request'})).structuredContent
    assert.equal(receipt.status,'pending');assert(receipt.approvalId)
    assert.equal((await post('actions/approval.decide',{id:receipt.approvalId,approve:true},{authorization})).status,403)
    await ok(await post('actions/approval.decide',{id:receipt.approvalId,approve:true},{cookie}))
    await ok(await post('actions/serviceAccount.rotate',{id:service.id,credentialVersion:1},{cookie}))
    assert.equal((await post('actions/site.health',{},{authorization})).status,401)
    assert.deepEqual(outbound,[])
  })

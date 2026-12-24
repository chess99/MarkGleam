import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled } from '../product.ts'
import { sql } from 'drizzle-orm'
import { write } from './db/select.ts'
import { checkDisabled, fixture, read, other } from './fixtures.ts'

test('停用 agents 后拒绝操作、隐藏接口并保留数据表', { skip: enabled('agents') }, () =>
  checkDisabled('agents', 'agent.create'))

test('101 个本人令牌可分页筛选，最早令牌撤销立即生效', { skip: !enabled('agents') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const { headers } = member
  const create = async (name: string) => {
    const res = await execute('actions/agent.create', { name, scopes: ['my.agents'] }, headers)
    assert.equal(res.status, 200)
    return res.json()
  }
  const first = await create('最早')
  for (let i = 0; i < 100; i++) await create('令牌' + i)
  const list = async (input: object) => (await execute('actions/my.agents', input, headers)).json()
  const more = await list({ status: 'active', limit: 100 })
  assert.equal(more.total, 101)
  assert.equal(more.items.length, 100)
  const last = await list({ status: 'active', offset: 100 })
  assert.equal(last.items.length, 1)
  assert.equal(last.items[0].id, first.id)
  for (const key of ['token', 'digest', 'email']) assert(!(key in last.items[0]))
  assert.equal((await execute('actions/my.agents', {})).status, 401)
  assert.equal((await execute('actions/my.agents', { userId: member.user.id }, owner.headers)).status, 400)
  assert.equal((await (await execute('actions/my.agents', {}, owner.headers)).json()).total, 0)
  const machine = { authorization: 'Bearer ' + first.token }
  const access = () => execute('actions/my.agents', {}, machine)
  assert.equal((await access()).status, 200)
  assert.equal((await execute('actions/agent.revoke', { id: first.id }, machine)).status, 403)
  assert.equal((await execute('actions/agent.revoke', { id: last.items[0].id }, headers)).status, 200)
  assert.equal((await access()).status, 401)
  assert.equal((await list({ status: 'revoked' })).items[0].id, first.id)
  assert.equal((await list({ status: 'active' })).total, 100)
  await write(db, async q => {
    q.s.agents = await q.repo.list('agentTokens', sql`WHERE id=${more.items[0].id}`)
  }, s => { s.agents[0].expiresAt = Date.now() - 1 })
  assert.equal((await list({ status: 'expired' })).total, 1)
  t.diagnostic('101 个有效令牌末页定位最早令牌，撤销后请求返回 401')
})

test('令牌期限、审批时重验、幂等键篡改与并发写入', { skip: !enabled('agents') || !enabled('billing') }, async () => {
  const { store, execute, register } = await fixture()
  const owner = await register()
  const create = (days: number) => execute('actions/agent.create', {
    name: 'ops', expiresInDays: days, scopes: ['credits.grant'],
  }, owner.headers)
  assert.equal((await create(0)).status, 400)
  const { token } = await (await create(1)).json()
  const headers = { authorization: 'Bearer ' + token, 'idempotency-key': 'retry' }
  const input = { userId: owner.user.id, amount: 20 }
  const send = () => execute('actions/credits.grant', input, headers)
  const responses = await Promise.all(Array.from({ length: 5 }, send))
  const ids = await Promise.all(responses.map(async r => (await r.json()).approvalId))
  assert(ids[0])
  assert.equal(new Set(ids).size, 1)
  assert.equal((await execute('actions/credits.grant', { ...input, amount: 21 }, headers)).status, 409)
  await write(store, async q => { q.s.agents = await q.repo.list("agentTokens", sql``) }, s => { s.agents[0].expiresAt = Date.now() - 1 })
  assert.equal((await send()).status, 401)
  assert.equal((await execute('actions/approval.decide', { id: ids[0], approve: true }, owner.headers)).status, 403)
  assert.equal((await read(store)).approvals[0].status, 'pending')
})

test('Agent 报价预览、审批变价回滚与重提', { skip: !enabled('agents') || !enabled('billing') }, async () => {
  const { register, execute, store } = await fixture()
  const owner = await register()
  const { token } = await (await execute('actions/agent.create',
    { name: '购买助手', scopes: ['billing.checkout'] }, owner.headers)).json()
  const agent = { authorization: 'Bearer ' + token }
  const request = (headers = agent) => execute('actions/billing.checkout', { planId: 'spark' }, headers)
  const preview = await (await request({ ...agent, 'x-preview': 'true' } as typeof agent)).json()
  assert.equal(preview.quote.price, 900)
  assert.equal(preview.quote.credits, 100)
  const { approvalId } = await (await request()).json()
  assert.equal((await read(store)).approvals[0].quote?.price, 900)
  const update = await execute('actions/billing.plan', { id: 'spark', name: 'Spark', price: 1234,
    interval: 'once', enabled: true, credits: 40 }, owner.headers)
  assert.equal(update.status, 200)
  const approve = (id: string) => execute('actions/approval.decide', { id, approve: true }, owner.headers)
  assert.equal((await approve(approvalId)).status, 409)
  assert.equal((await read(store)).domain.orders.length, 0)
  const changed = await (await request()).json()
  assert.equal((await approve(changed.approvalId)).status, 200)
  assert.equal((await read(store)).domain.orders[0].amount, 1234)
})

test('MCP 单项查询授权只读且不继承全站管理权限', { skip: !enabled('agents') || !enabled('billing') }, async () => {
  const { execute, register } = await fixture()
  const owner = await register()
  const member = await register(other)
  const input = { name: '订单查询', scopes: ['billing.orders'] }
  assert.equal((await execute('actions/agent.create', input, member.headers)).status, 400)
  const { token } = await (await execute('actions/agent.create', input, owner.headers)).json()
  const headers = { authorization: 'Bearer ' + token }
  const call = async (method: string, params = {}) => {
    const response = await execute('mcp', { jsonrpc: '2.0', id: 1, method, params }, headers)
    return (await response.json()).result
  }
  const { tools } = await call('tools/list')
  assert.equal(tools.length, 1)
  assert.equal(tools[0].name, 'billing.orders')
  assert.equal(tools[0].annotations.readOnlyHint, true)
  const checkout = await execute('actions/billing.checkout', { planId: 'spark' }, member.headers)
  const { orderId } = await checkout.json()
  await execute('actions/billing.pay', { orderId }, member.headers)
  const listing = await call('tools/call', { name: 'billing.orders', arguments: { userId: member.user.id } })
  const result = await call('tools/call', { name: 'billing.orders', arguments: { userId: member.user.id, orderId } })
  assert.deepEqual(result.structuredContent, listing.structuredContent)
  assert.deepEqual((await call('tools/call', { name: 'billing.orders', arguments: { orderId, userId: owner.user.id } }))
    .structuredContent, { total: 0, items: [] })
  for (const field of ['credits', 'planName', 'userName', 'checkout', 'reference']) {
    assert.ok(!(field in result.structuredContent.items[0]), field)
  }
  assert.equal(result.structuredContent.total, 1)
  assert.equal(result.structuredContent.items[0].id, orderId)
  assert.ok(!JSON.stringify(result).includes('sandbox:'))
  assert.ok(!JSON.stringify(result).includes(member.user.email))
  for (const name of ['admin.read', 'admin.users', 'billing.refunds', 'billing.refund']) {
    const denied = await call('tools/call', { name, arguments: {} })
    assert.equal(denied.isError, true)
  }
})

test('Agent 范围与运营权限取交集，审批执行重验，撤销后重新授予不会复活旧令牌',
  { skip: !enabled('agents') || !enabled('content') || !enabled('billing') }, async () => {
    const { register, execute, store } = await fixture()
    const owner = await register()
    const staff = await register(other)
    const manage = async (op: string, data: object) => {
      const response = await execute('actions/role.' + op, data, owner.headers)
      assert.equal(response.status, 200)
      return response.json()
    }
    const assign = (role: object, assigned = true) =>
      manage('assign', { ...role, userId: staff.user.id, assigned })
    const create = (scopes: string[]) => execute('actions/agent.create', { name: '运营助手', scopes }, staff.headers)
    const scopes = ['post.publish', 'billing.orders']
    assert.equal((await create(scopes)).status, 400)
    const readOnly = await (await create(['workspace.read'])).json()
    const group = await assign(await manage('save', { name: '运营', scopes }))
    const overlap = await assign(await manage('save', { name: '财务', scopes: ['billing.orders'] }))
    assert.equal((await create([...scopes, 'billing.refund'])).status, 400)
    const agent = { authorization: 'Bearer ' + (await (await create(scopes)).json()).token }
    const narrow = { authorization: 'Bearer ' + (await (await create(['post.publish'])).json()).token }
    const call = async (method: string, params = {}) => (await (await execute('mcp',
      { jsonrpc: '2.0', id: 1, method, params }, agent)).json()).result
    const list = async () => (await call('tools/list')).tools.map((x: { name: string }) => x.name).sort()
    assert.deepEqual(await list(), [...scopes].sort())
    assert.deepEqual(await (await execute('operations', undefined, agent)).json().then(ops =>
      ops.map((v: { name: string }) => v.name).sort()), [...scopes].sort())
    assert.equal((await execute('actions/billing.orders', {}, { authorization: 'Bearer ' + readOnly.token })).status, 403)
    assert.equal((await execute('actions/role.revoke', group, agent)).status, 403)
    assert.equal((await call('tools/call', { name: 'admin.read', arguments: {} })).isError, true)
    const post = { title: '发布', body: '正文', slug: 'first' }
    const request = await call('tools/call', { name: 'post.publish', arguments: post })
    assert.equal(request.structuredContent.status, 'pending')
    const approve = (id: string) => execute('actions/approval.decide', { id, approve: true }, owner.headers)
    assert.equal((await read(store)).domain.posts.length, 0)
    assert.equal((await approve(request.structuredContent.approvalId)).status, 200)
    assert.equal((await read(store)).domain.posts.length, 1)
    const waiting = await (await execute('actions/post.publish', { ...post, slug: 'second' }, agent)).json()
    const reduced = await assign(group, false)
    assert.deepEqual(await list(), ['billing.orders'])
    assert.equal((await execute('operations', undefined, narrow)).status, 401)
    assert.equal((await execute('actions/post.publish', post, agent)).status, 403)
    assert.equal((await read(store)).approvals[0].status, 'rejected')
    const restored = await assign(reduced)
    assert.deepEqual(await list(), ['billing.orders'])
    assert.equal((await approve(waiting.approvalId)).status, 409)
    assert.equal((await read(store)).domain.posts.length, 1)
    await manage('revoke', overlap)
    assert.deepEqual(await list(), ['billing.orders'])
    await manage('revoke', restored)
    assert.equal((await execute('operations', undefined, agent)).status, 401)
    assert.equal((await execute('actions/billing.orders', {}, staff.headers)).status, 403)
    assert.deepEqual((await read(store)).roles, [])
  })

test('审计超过千条仍保留；按 UTC 日界线私有导出，不覆盖、不清库',async t=>{
  const {mkdtemp,readFile,rm}=await import('node:fs/promises'), {tmpdir}=await import('node:os'), {join}=await import('node:path')
  const {sqliteStore}=await import('./local.ts'), {archiveAudit}=await import('./backup.ts'), {maintain}=await import('./db/select.ts')
  const root=await mkdtemp(join(tmpdir(),'tenon-audit-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const db=await sqliteStore(root)
  try {
    await db.atomic([{query:sql`INSERT INTO audit_logs(id,user_id,operation,status,created_at) WITH RECURSIVE seq(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM seq WHERE i<1004) SELECT 'test-'||i,'system','local.action','succeeded',1000+i FROM seq`,expected:1005},
      {query:sql`INSERT INTO audit_logs(id,user_id,operation,created_at) VALUES('boundary','system','control',86400000)`,expected:1}])
    await maintain(db); assert.equal((await db.unit(u=>u.rows(sql`SELECT COUNT(*) AS n FROM audit_logs`)))[0].n,1006)
  }finally{await db.close()}
  const output=join(root,'audit.jsonl'),env={TENON_DATA_DIR:root,TENON_SANDBOX:'true'}
  assert.equal((await archiveAudit(env,output,'1970-01-02')).count,1005)
  const rows=(await readFile(output,'utf8')).trim().split('\n').map(line=>JSON.parse(line));assert.equal(new Set(rows.map(r=>r.id)).size,1005)
  assert(!rows.some(r=>r.id==='boundary'))
  await assert.rejects(archiveAudit(env,output,'1970-01-02'))
})


test('仅已授权机器读取留审计；浏览器校验失败、未授权访问与预演不落审计', {skip:!enabled('agents')}, async t=>{
  const {db,execute,register}=await fixture()
  t.after(()=>db.close())
  const admin=await register()
  const issue=async (scope:string)=>{
    const response=await execute('actions/agent.create',{name:scope,scopes:[scope]},admin.headers)
    assert.equal(response.status,200)
    return response.json()
  }
  const scope='site.health', credential=await issue(scope), restricted=await issue('my.agents')
  const headers={authorization:'Bearer '+credential.token}
  const health=(input:object,headers:Record<string,string>)=>execute('actions/'+scope,input,headers)
  assert.equal((await health({},admin.headers)).status,200)
  assert.equal((await health({invalid:true},admin.headers)).status,400)
  assert.equal((await health({},{})).status,401)
  assert.equal((await health({},{authorization:'Bearer '+restricted.token})).status,403)
  assert.equal((await health({}, {...headers,'x-preview':'true'})).status,200)
  assert.equal((await health({},headers)).status,200)
  assert.equal((await health({invalid:true},headers)).status,400)
  const audit=await db.unit(u=>u.rows(sql`SELECT agent_id,status,duration_ms FROM audit_logs WHERE operation=${scope} ORDER BY status`))
  assert.deepEqual(audit.map(r=>r.status),['failed','read'])
  assert(audit.every(r=>r.agent_id===credential.id && r.duration_ms!==null && Number(r.duration_ms)>=0))
})

test('管理员重置密码会吊销个人令牌但保留已独立签发的服务账户', {skip:!enabled('agents')}, async t=>{
  const {db,execute,register}=await fixture()
  t.after(()=>db.close())
  const admin=await register()
  const verify=await (await execute('auth/resend',{},admin.headers)).json()
  assert.equal((await execute('auth/verify',{token:new URL(verify.previewUrl,'https://localhost').searchParams.get('token')},admin.headers)).status,200)
  const personal=await (await execute('actions/agent.create',{name:'personal',scopes:['site.health']},admin.headers)).json()
  const service=await (await execute('actions/serviceAccount.create',{name:'ops-bot',scopes:['site.health']},admin.headers)).json()
  const personalAuth={authorization:'Bearer '+personal.token}
  const serviceAuth={authorization:'Bearer '+service.token}
  assert.equal((await execute('actions/site.health',{},personalAuth)).status,200)
  assert.equal((await execute('actions/site.health',{},serviceAuth)).status,200)
  const reset=await (await execute('auth/forgot',{email:admin.user.email})).json()
  assert.equal((await execute('auth/reset',{token:new URL(reset.previewUrl,'https://localhost').searchParams.get('token'),password:'Reset-Admin-Password-2026'})).status,200)
  assert.equal((await execute('actions/site.health',{},personalAuth)).status,401)
  assert.equal((await execute('actions/site.health',{},serviceAuth)).status,200)
})

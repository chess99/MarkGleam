import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from 'drizzle-orm'
import { enabled } from '../product.ts'
import { sqliteStore } from './local.ts'
import { a, b, admin, setup } from '../domain/fixtures.ts'
import { access } from './db/repo.ts'
import { search } from './db/search.ts'
import { write } from './db/select.ts'
import { available } from './features.ts'
import type { D1Database } from '@cloudflare/workers-types'
import { openD1 } from './db/runtime.ts'
import { checkDisabled, fixtureDb, fixture, other } from './fixtures.ts'

test('停用 billing 后拒绝操作、隐藏接口并保留数据表', { skip: enabled('billing') }, () =>
  checkDisabled('billing', 'billing.checkout'))

test('期间报告按时区和各自入账日比较，跨期退款及不同币种不混算', {skip:!enabled('billing')},async t=>{
  const {db,execute,register}=await fixture();t.after(()=>db.close())
  const owner=await register(), member=await register(other)
  const midnight=Date.parse('2026-01-02T00:00:00+08:00')
  await write(db,async()=>{},s=>{
    const base={userId:member.user.id,planId:'spark',interval:'once' as const,credits:0,createdAt:midnight-86_400_000}
    s.domain.orders.push(
      {...base,id:'old',amount:900,currency:'USD',status:'refunded',paidAt:midnight-1,refundedAt:midnight,
        commission:{amount:180,userId:owner.user.id}},
      {...base,id:'new',amount:500,currency:'CNY',status:'paid',paidAt:midnight+1},
      {...base,id:'tomorrow',amount:999,currency:'CNY',status:'paid',paidAt:midnight+86_400_000},
      {...base,id:'unpaid',amount:15000,currency:'USD',status:'pending'})
  })
  const period={start:'2026-01-02',end:'2026-01-02',zone:'Asia/Shanghai'}
  const query=(input:object,h:Record<string,string>)=>execute('actions/billing.periodReport',input,h)
  assert.equal((await query(period,{})).status,401)
  assert.equal((await query(period,member.headers)).status,403)
  for(const invalid of [{end:'2026-02-30'},{zone:'unknown'},{end:'2025-01-01'},{end:'2028-01-01'}])
    assert.equal((await query({...period,...invalid},owner.headers)).status,400)
  const result=await (await query(period,owner.headers)).json(), usd=result.current.currencies.USD, cny=result.current.currencies.CNY
  assert.deepEqual([usd.payments,usd.refunds,usd.paid,usd.net,cny.net,cny.buyers,result.previous.currencies.USD.net],[0,1,0,-900,500,1,900])
  if(enabled('affiliate'))assert.deepEqual([usd.netCommission,usd.afterCommission],[-180,-720])
  assert.equal(result.profit,null)
  assert.deepEqual(result.comparison[0].signals,['refunds-exceed-payments','no-payments-after-active-period'])
  const utc=await (await query({...period,zone:'UTC'},owner.headers)).json()
  assert.equal(utc.current.currencies.CNY.net,999)
})

test('新站预览默认商品，初始化后清空目录不会展示或售卖默认商品', { skip: !enabled('billing') }, async t => {
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  assert.equal((await (await execute('state')).json()).data.plans.length, 3)
  const { headers, user } = await register()
  const call = (name: string, args = {}) => execute('actions/' + name, args, headers)
  assert.deepEqual(await (await call('billing.plans', { query: 'no-such-plan' })).json(), { total: 0, items: [] })
  await db.atomic([{ query: sql`DELETE FROM plans WHERE EXISTS (
    SELECT 1 FROM app_config WHERE key='module:billing:seeded')`, expected: 3 }])
  for (const session of [undefined, headers]) {
    const { data } = await (await execute('state', undefined, session)).json()
    assert.deepEqual(data.plans, [])
    if (session) assert.deepEqual(data.admin.plans, [])
  }
  assert.deepEqual(await (await call('billing.plans')).json(), { total: 0, items: [] })
  assert.equal((await call('billing.checkout', { planId: 'spark' })).status, 404)
  const gift = { planId: 'studio-month', memberDays: 7 }
  assert.equal((await call('billing.gift', { ...gift, userId: user.id })).status, 404)
  assert.equal((await call('redeem.create', { ...gift, days: 2, limit: 1 })).status, 404)
})

test('关闭计费模块会隐藏目录与会员，同时拒绝管理员发放', async () => {
  const { product } = await import('../product.ts')
  const { register, execute } = await fixture()
  const owner = await register()
  const original = product.features
  try {
    product.features = original.filter(f => f !== 'billing')
    const state = await (await execute('state', undefined, owner.headers)).json()
    assert.deepEqual(state.data.plans, [])
    assert.deepEqual(state.data.admin.plans, [])
    assert.equal(state.data.membership, null)
    assert.equal((await execute('actions/billing.gift',
      { userId: owner.user.id, planId: 'studio-month', memberDays: 7 }, owner.headers)).status, 403)
  } finally { product.features = original }
})

test('105 笔一次性订单之后仍可复用并查询原月付订单，跨用户查询返回 404', {
  skip: !enabled('billing'),
}, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const admin = await register(), buyer = await register(other)
  const call = async (name: string, args: object) => {
    const response = await execute('actions/' + name, args, buyer.headers)
    assert.equal(response.status, 200)
    return response.json()
  }
  const monthly = { planId: 'studio-month' }
  const first = await call('billing.checkout', monthly)
  const args = { orderId: first.orderId }
  assert.equal(first.order.id, args.orderId)
  assert.equal(first.order.amount, 1900)
  // 保证先后两批的创建时间不同，同毫秒订单由随机编号决定次序。
  await new Promise(resolve => setTimeout(resolve, 5))
  for (let i = 0; i < 105; i++) await call('billing.checkout', { planId: 'spark' })
  const { data } = await (await execute('state', undefined, buyer.headers)).json()
  assert(!data.orders.some((o: { id: string }) => o.id === first.orderId))
  assert.deepEqual(await call('billing.checkout', monthly), first)
  assert.deepEqual(await call('billing.order', args), first.order)
  const last = await call('my.orders', { offset: 105 })
  assert.equal(last.total, 106)
  assert.deepEqual(last.items, [first.order])
  assert.equal((await execute('actions/billing.order', args, admin.headers)).status, 404)
  assert.equal((await execute('actions/billing.order', args)).status, 401)
  if (enabled('agents')) {
    const { token } = await call('agent.create', { name: '核对订单', scopes: ['billing.order', 'my.orders'] })
    const agent = { authorization: 'Bearer ' + token }
    assert.deepEqual(await (await execute('actions/billing.order', args, agent)).json(), first.order)
    assert.deepEqual(await (await execute('actions/my.orders', { offset: 105 }, agent)).json(), last)
    assert.equal((await execute('actions/my.ledger', {}, agent)).status, 403)
  }
  await call('billing.pay', args)
  const paid = await call('billing.order', args)
  assert.equal(paid.status, 'paid')
  for (const key of ['reference', 'commission', 'checkout', 'invoiceId']) assert(!(key in paid))
  const renew = await call('billing.renew', {})
  assert.equal(renew.order.manualRenewal, true)
  assert.deepEqual(await call('billing.order', { orderId: renew.orderId }), renew.order)
})

test("管理员查询分权、分页与脱敏，禁止使用隐藏字段检索", { skip: !enabled("billing") }, async t => {
  const { ctx, run, order, generate, records } = setup()
  run(a, "system.signup")
  const paid = order()
  run(a, "billing.pay", paid)
  if (enabled("ai")) run(a, "ai.finish", { ...generate(), success: true })
  ctx.now++
  const refunded = order()
  run(a, "billing.pay", refunded)
  run(admin, "billing.refund", refunded)
  ctx.now++
  const pending = order()
  const db = await sqliteStore(":memory:")
  t.after(() => db.close())
  await write(db, async () => {}, s => { s.users = ctx.users; s.domain = records() })
  const lookup = (name: string, args = {}) => {
    const filter = run(admin, name, args)
    return access(db, repo => search(repo, name, filter))
  }
  for (const name of ["admin.users", "admin.timeline", "ai.tasks", "billing.orders", "billing.payments", "billing.refunds"].filter(available)) {
    assert.throws(() => run(a, name, { userId: a.id }), /需要管理员权限/)
    assert.throws(() => run(null, name, { userId: a.id }), /请先登录/)
    assert.throws(() => lookup(name, { userId: a.id, limit: 101 }))
    assert.throws(() => lookup(name, { userId: a.id, offset: -1 }))
  }
  assert.equal((await lookup("admin.users", { query: "@example.org" })).total, 0)
  const person = await lookup("admin.users", { query: a.email.toUpperCase() })
  assert.equal(person.total, 1)
  assert.equal(person.items[0].maskedEmail, "a***@example.org")
  assert.ok(!("email" in person.items[0]))
  assert.equal((await lookup("admin.users", { status: "unverified" })).total, 0)
  assert.throws(() => lookup("admin.timeline"))
  assert.ok((await lookup("admin.timeline", { userId: a.id })).total > 1)
  assert.equal((await lookup("admin.timeline", { userId: b.id })).total, 0)
  if (enabled("ai")) {
    const tasks = await lookup("ai.tasks", { userId: a.id, query: "IMAGE", status: "succeeded" })
    assert.equal(tasks.total, 1)
    assert.ok(!("prompt" in tasks.items[0]) && !("output" in tasks.items[0]))
    assert.equal((await lookup("ai.tasks", { query: "石榴" })).total, 0)
  }
  const page = await lookup("billing.orders", { userId: a.id, limit: 1 })
  assert.equal(page.total, 3)
  assert.equal(page.items[0].id, pending.orderId)
  assert.equal((await lookup("billing.orders", { offset: 1, limit: 1 })).items[0].id, refunded.orderId)
  assert.equal((await lookup("billing.orders", { offset: 10 })).items.length, 0)
  assert.equal((await lookup("billing.orders", { query: "sandbox:" })).total, 0)
  const payments = await lookup("billing.payments")
  assert.equal(payments.total, 2)
  assert.equal(payments.items[0].id, refunded.orderId)
  assert.equal((await lookup("billing.payments", { status: "paid" })).total, 1)
  assert.throws(() => lookup("billing.payments", { status: "pending" }))
  assert.equal((await lookup("billing.refunds")).total, 1)
  assert.equal((await lookup("billing.refunds", { query: paid.orderId })).total, 0)
  for (const key of ["checkout", "commission", "reference", "invoiceId"]) {
    assert.ok(!payments.items.some(o => key in o))
  }
})

test('exact local order reads keep scopes, projection and persisted state unchanged', {
  skip: !enabled('billing'),
}, async t => {
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const write = async (action: string, args: object, headers = member.headers) => {
    const response = await execute('actions/' + action, args, headers)
    assert.equal(response.status, 200)
    return response.json()
  }
  const { orderId } = await write('billing.checkout', { planId: 'spark' })
  await write('billing.checkout', { planId: 'spark' }, owner.headers)
  const lookup = (args: object, headers = owner.headers) => execute('actions/billing.orders', args, headers)
  const exact = { orderId, userId: member.user.id, limit: 1 }
  const snapshot = () => db.unit(async tx => {
    const rows = []
    for (const table of ['orders', 'credit_ledger', 'credit_batches', 'audit_logs',
      'outbox_deliveries', 'idempotency_receipts']) {
      rows.push(await tx.rows(sql`SELECT * FROM ${sql.identifier(table)} ORDER BY 1`))
    }
    return rows
  })
  const pending = await snapshot()
  const first = await (await lookup(exact)).json()
  assert.equal(first.total, 1)
  assert.equal(first.items[0].status, 'pending')
  assert.deepEqual(await (await lookup({ query: orderId, userId: member.user.id })).json(), first)
  for (const filter of [{ orderId: orderId.slice(0, 8) }, { orderId: 'missing' }, { orderId: 'spark' },
    { orderId: orderId + '%_' }, { userId: owner.user.id }, { status: 'paid' },
    { query: 'no-such-plan' }]) {
    assert.deepEqual(await (await lookup({ ...exact, ...filter })).json(), { total: 0, items: [] })
  }
  assert.deepEqual(await (await lookup({ ...exact, offset: 1 })).json(), { total: 1, items: [] })
  for (const invalid of [17, '', '   ', 'x'.repeat(129)]) {
    assert.equal((await lookup({ orderId: invalid })).status, 400)
  }
  assert.equal((await lookup(exact, member.headers)).status, 403)
  assert.equal((await execute('actions/billing.orders', exact)).status, 401)
  assert.equal((await execute('actions/billing.payments', { orderId }, owner.headers)).status, 400)
  assert.deepEqual(await snapshot(), pending)

  await write('billing.pay', { orderId })
  const paid = await snapshot()
  const second = await (await lookup(exact)).json()
  assert.equal(second.items[0].status, 'paid')
  assert.ok(second.items[0].paidAt)
  for (const field of ['checkout', 'reference', 'invoiceId', 'commission', 'email']) {
    assert.ok(!(field in second.items[0]), field)
  }
  assert.deepEqual(await snapshot(), paid)
})

for (const engine of ['sqlite','d1']) test(engine+' 促销折价按商品和订单冻结、拒绝叠加及旧报价，暂停不影响已有订单', {skip:!enabled('billing')},async t=>{
  const proxy=engine==='d1' ? await(await import('wrangler')).getPlatformProxy<{DB:D1Database}>({persist:false,remoteBindings:false,envFiles:[]}) : undefined
  const sqlite=proxy ? undefined : await sqliteStore(':memory:')
  const db=sqlite ?? await openD1(proxy!.env.DB,'sandbox')
  t.after(async()=>{await sqlite?.close();await proxy?.dispose()})
  const {execute,register}=fixtureDb(db,{TENON_SANDBOX:'true'})
  const seller=await register(), buyer=await register(other)
  const call=(op:string,input:object,admin=false)=>execute('actions/'+op,input,admin?seller.headers:buyer.headers)
  const checked=async(op:string,input:object,admin=false)=>{
    const r=await call(op,input,admin), data=await r.json()
    assert.equal(r.status,200,JSON.stringify(data));return data
  }
  const now=Date.now(),code='WEEKEND',planId='studio-month', common={code,planId}
  const promo={...common,basisPoints:1250,startsAt:now-2000,expiresAt:now+86400000}
  assert.equal((await call('billing.promoCreate',promo)).status,403)
  assert.equal((await checked('billing.promoCreate',promo,true)).id,code)
  assert.equal((await call('billing.promoCreate',promo,true)).status,409)
  assert.equal((await checked('billing.promotions',{query:'WEEK'},true)).items.length,1)
  assert.equal((await call('billing.promotions',{})).status,403)
  assert.equal((await call('billing.promoQuote',{planId:'spark',code})).status,409)
  const q=await checked('billing.promoQuote',{...common,code:' weekend '})
  assert.equal(q.amount,1663);assert.equal(q.listPrice,1900)
  const args={planId,promoCode:code,expectedPromoPrice:q.amount,expectedPromoCnyPrice:q.cnyPrice??0}
  assert.equal((await call('billing.checkout',{...args,promoCode2:code})).status,400)
  assert.equal((await call('billing.checkout',{planId,promoCode:code})).status,409)
  assert.equal((await call('billing.checkout',{...args,expectedPromoPrice:q.amount-1})).status,409)
  const x=await checked('billing.checkout',args);assert.equal(x.order.amount,1663);assert.equal(x.order.promotion.listPrice,1900)
  assert.equal(x.order.manualRenewal,true)
  assert.equal((await checked('billing.checkout',args)).orderId,x.orderId)
  await checked('billing.promoState',{code,status:'paused'},true)
  assert.equal((await call('billing.promoQuote',common)).status,409)
  await checked('billing.pay',{orderId:x.orderId})
  const settled=await checked('billing.order',{orderId:x.orderId})
  assert.equal(settled.amount,1663);assert.equal(settled.promotion.code,code);assert.equal(settled.status,'paid')
})

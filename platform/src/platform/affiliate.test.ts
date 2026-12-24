import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled, product } from '../product.ts'
import { sqliteStore } from './local.ts'
import { record } from './model.ts'
import { pay, refund } from '../domain/commerce.ts'
import { sql } from 'drizzle-orm'
import { ensureReferral, maintain, reconcileModules, write } from './db/select.ts'
import { backup, restore, snapshot, verify } from './backup.ts'
import { openD1 } from './db/runtime.ts'
import type { D1Database } from '@cloudflare/workers-types'
import { checkDisabled, fixture, fixtureDb, read, other } from './fixtures.ts'

test('停用 affiliate 后拒绝操作、隐藏接口并保留数据表', { skip: enabled('affiliate') }, () =>
  checkDisabled('affiliate', 'affiliate.withdraw'))

for (const kind of ['sqlite','d1']) test(kind+' 渠道申请、注册归因、逐单分摊、退款冲回与现金对账', {skip: !enabled('affiliate')}, async t => {
  const fixtureState = async () => {
    if (kind === 'sqlite') {
      const result = await fixture()
      t.after(()=>result.db.close())
      return result
    }
    const {getPlatformProxy}=await import('wrangler')
    const proxy=await getPlatformProxy<{DB:D1Database}>({persist:false,remoteBindings:false,envFiles:[]})
    t.after(()=>proxy.dispose())
    return fixtureDb(await openD1(proxy.env.DB,'sandbox'),{TENON_SANDBOX:'true'})
  }
  const {db,register,execute}=await fixtureState()
  const admin=await register(), partner=await register(other)
  type Headers = Record<string,string>
  const send=(name:string,input:object,headers:Headers={})=>execute('actions/'+name,input,headers)
  const ok=async(name:string,input:object,h:Headers=admin.headers)=>{
    const res=await send(name,input,h), result=await res.json()
    assert.equal(res.status,200,JSON.stringify(result));return result
  }
  const early=await ok('affiliate.apply',{reason:'说明不足'},partner.headers)
  await ok('affiliate.review',{id:early.id,approve:false,note:'请补充渠道'})
  const {id}=await ok('affiliate.apply',{reason:'行业月报'},partner.headers)
  assert.notEqual(early.id,id)
  assert.equal((await ok('affiliate.applications',{status:'rejected'})).items[0].note,'请补充渠道')
  assert.equal((await send('affiliate.channel',{label:'周报'},partner.headers)).status,403)
  assert.equal((await send('affiliate.review',{id,approve:true},partner.headers)).status,403)
  await ok('affiliate.review',{id,approve:true,note:'通过'})
  assert.equal((await send('affiliate.review',{id,approve:false,note:'重放'},admin.headers)).status,409)
  const {id:channel}=await ok('affiliate.channel',{label:'周报'},partner.headers)
  assert.equal((await send('affiliate.channelState',{id:channel,active:false},admin.headers)).status,404)
  const buyer=await register({...other,email:'buyer@example.org',ref:channel})
  await ok('affiliate.channelState',{id:channel,active:false},partner.headers)
  const organic=await register({...other,email:'organic@example.org',ref:channel})
  const {orderId}=await ok('billing.checkout',{planId:'spark'},buyer.headers)
  await ok('billing.pay',{orderId},buyer.headers)
  const {orderId:organicId}=await ok('billing.checkout',{planId:'spark'},organic.headers)
  await ok('billing.pay',{orderId:organicId},organic.headers)
  const portal=await ok('affiliate.portal',{},partner.headers)
  assert(!('reviewerId' in portal.application))
  assert.deepEqual(portal.stats[channel],{signups:1,orders:1,buyers:1})
  const listing=await ok('affiliate.applications',{query:partner.user.id,status:'approved'})
  assert.deepEqual([listing.items[0].signups,listing.items[0].buyers],[1,1])
  const lines=()=>ok('affiliate.myLines',{},partner.headers)
  const first=(await lines()).items[0]
  assert.deepEqual([first.status,first.currency,first.channel,first.commission,first.paidOut,first.basisPoints],['accrued','USD','周报',180,0,2000])
  assert(!('userId' in first)&&!('email' in first)&&!('account' in first))
  assert.equal((await ok('affiliate.myLines',{},buyer.headers)).total,0)
  assert.equal((await send('affiliate.myLines',{userId:partner.user.id},buyer.headers)).status,400)
  assert.equal((await send('affiliate.lines',{},buyer.headers)).status,403)
  assert.equal((await send('affiliate.applications',{})).status,401)
  const payout=await ok('affiliate.withdraw',{amount:110,account:'internal-destination'},partner.headers)
  const ref={...payout,approve:true,reference:'manual-01'}
  const decisions=await Promise.all([send('affiliate.decide',ref,admin.headers),send('affiliate.decide',ref,admin.headers)])
  assert.deepEqual(decisions.map(r=>r.status).sort(),[200,409])
  assert.equal((await lines()).items[0].status,'partly-paid')
  await ok('billing.refund',{orderId})
  const reversed=(await lines()).items[0]
  assert.deepEqual([reversed.status,reversed.commission,reversed.paidOut],['reversed',180,110])
  assert.equal((await (await execute('state',undefined,partner.headers)).json()).data.affiliate.available,-110)
  const today=new Date().toISOString().slice(0,10), period={start:today,end:today,zone:'UTC'}
  const exported=await ok('affiliate.payoutExport',period)
  assert.equal(exported.items[0].reference,'manual-01')
  assert(!JSON.stringify(exported).includes('internal-destination'))
  assert.equal((await send('affiliate.payoutExport',period,partner.headers)).status,403)
  if(enabled('agents')){
    const {token}=await ok('agent.create',{name:'fixture',scopes:['billing.periodReport']})
    const machine={authorization:'Bearer '+token}
    assert.equal((await send('billing.periodReport',period,machine)).status,200)
    for(const name of ['affiliate.payoutExport','affiliate.withdrawals','affiliate.review','affiliate.decide']) {
      assert.equal((await send('agent.create',{name:'forbidden',scopes:[name]},admin.headers)).status,400)
      assert.equal((await send(name,name==='affiliate.withdrawals'?{}:period,machine)).status,403,name)
    }
    assert.equal((await send('billing.periodReport',period,partner.headers)).status,403)
  }
  const password=crypto.randomUUID()
  const archive=verify(await backup(db,password),password)
  const target=await sqliteStore(':memory:');t.after(()=>target.close())
  await restore(target,archive,true)
  assert.equal((await snapshot(target)).affiliate_allocations.length,1)
  const legacy=structuredClone(archive)
  for(const name of ['affiliate_partners','affiliate_channels','affiliate_sources','affiliate_allocations','affiliate_payments'])delete legacy.tables[name]
  const old=await sqliteStore(':memory:');t.after(()=>old.close())
  // 新渠道分配记录不能伪装为旧快照。真实旧版的佣金仅含用户、金额、解冻时间。
  await assert.rejects(restore(old,legacy,true),/备份数据/)
  for(const row of legacy.tables.orders) if(row.commission_json){
    const c=JSON.parse(String(row.commission_json));delete c.channelId;delete c.basisPoints
    row.commission_json=JSON.stringify(c)
  }
  await restore(old,legacy,true)
  assert.equal((await snapshot(old)).withdrawals[0].status,'paid')
})

test('预演只读，登录用户按需补码，指定批次和连续补齐均可重试', {
  skip: !enabled('affiliate') || !enabled('billing'),
}, async t => {
  const { db, register, execute } = await fixture()
  const features = product.features
  t.after(async () => { product.features = features; await db.close() })
  product.features = []
  const users = []
  for (let i = 0; i < 5; i++) users.push(await register({ ...other, email: 'user' + i + '@example.org' }))
  product.features = features
  const before = await snapshot(db)
  for (const batchSize of [0, -1, 1.5, 1001, NaN])
    await assert.rejects(reconcileModules(db, { batchSize }), RangeError)
  const preview = () => reconcileModules(db, { dryRun: true })
  assert.deepEqual(await preview(), { billingSeeded: true, referralsBackfilled: 0, remainingReferrals: 5, dryRun: true })
  assert.deepEqual(await snapshot(db), before)

  const { user, headers } = users[0]
  const state = await (await execute('state', undefined, headers)).json()
  assert.match(state.data.referralCode, /^[A-F0-9]{16}$/)
  assert.equal((await ensureReferral(db, user.id))?.code, state.data.referralCode)
  assert.deepEqual((await snapshot(db)).referrals.map(r => r.user_id), [user.id])
  assert.equal((await preview()).remainingReferrals, 4)
  assert.deepEqual(await reconcileModules(db, { batchSize: 2 }),
    { billingSeeded: false, referralsBackfilled: 2, remainingReferrals: 2 })
  assert((await snapshot(db)).app_config.some(c => c.key === 'module:affiliate:cursor'))
  assert.deepEqual(await reconcileModules(db, { batchSize: 1, drain: true }),
    { billingSeeded: false, referralsBackfilled: 2, remainingReferrals: 0 })
  const final = await snapshot(db)
  assert(!final.app_config.some(c => c.key === 'module:affiliate:cursor'))
  assert.equal(new Set(final.referrals.map(r => r.code)).size, 5)
  assert.equal(final.referrals.find(r => r.user_id === user.id)?.code, state.data.referralCode)
  assert.equal((await preview()).remainingReferrals, 0)
})

test('自动补齐按创建时间和编号排序，请求最多 50 人、维护最多 100 人', {
  skip: !enabled('affiliate') || !enabled('billing'),
}, async t => {
  const { db, execute } = await fixture()
  t.after(() => db.close())
  await write(db, async () => {}, s => {
    for (let i = 150; i >= 0; i--) {
      const id = String(i).padStart(3, '0')
      s.users.push({ id, email: id + '@example.org', name: id, role: 'user', verified: true, createdAt: i === 150 ? 1 : 2 })
    }
  })
  assert.equal((await execute('state')).status, 200)
  const cursor = async () => {
    const row = (await snapshot(db)).app_config.find(c => c.key === 'module:affiliate:cursor')
    return row && JSON.parse(String(row.value_json))
  }
  const first = (await snapshot(db)).referrals.map(r => r.user_id).sort()
  assert.equal(first.length, 50)
  assert.deepEqual(first.slice(-2), ['048', '150'])
  assert.deepEqual(await cursor(), { id: '048', createdAt: 2 })
  await maintain(db)
  assert.equal((await snapshot(db)).referrals.length, 150)
  assert.deepEqual(await cursor(), { id: '148', createdAt: 2 })
  assert.equal((await execute('state')).status, 200)
  assert.equal((await snapshot(db)).referrals.length, 151)
  assert.equal(await cursor(), undefined)
})

test('沙盒和生产空库的访客请求不会阻止后续 API 为导入账户补齐模块数据', { skip: !enabled('affiliate') || !enabled('billing') }, async t => {
  for (const env of [{ TENON_SANDBOX: 'true' }, { TENON_SANDBOX: 'false' }]) {
    const { db, execute } = await fixture(env)
    t.after(() => db.close())
    assert.equal((await execute('state')).status, 200)
    await db.atomic([
      { query: sql`INSERT INTO users (id,email,name,role,verified,created_at)
          VALUES ('imported','imported@example.org','导入用户','user',1,1)`, expected: 1 },
      { query: sql`INSERT INTO workspaces (id,name,kind,owner_user_id,created_at)
          VALUES ('personal','个人','personal','imported',1)`, expected: 1 },
      { query: sql`INSERT INTO workspace_members VALUES ('personal','imported','owner')`, expected: 1 },
    ])
    assert.equal((await execute('state')).status, 200)
    const { plans, referrals } = await snapshot(db)
    assert.equal(plans.length, 3)
    assert.equal(referrals[0].user_id, 'imported')
    assert.match(String(referrals[0].code), /^[A-F0-9]{16}$/)
  }
})

test('已有账户启用计费和推广后补齐商品与邀请码，重试保留定制和主动清空的目录', { skip: !enabled('affiliate') || !enabled('billing') }, async t => {
  const { db, execute, register } = await fixture()
  const features = product.features
  t.after(async () => { product.features = features; await db.close() })
  const idle = { billingSeeded: false, referralsBackfilled: 0, remainingReferrals: 0 }
  assert.equal((await execute('state')).status, 200)
  assert.deepEqual(await reconcileModules(db), idle)
  await assert.rejects(backup(db, crypto.randomUUID()), /数据库为空/)
  product.features = []
  const { headers } = await register()
  await register(other)
  const old = await snapshot(db)
  assert.deepEqual([old.plans, old.referrals, old.app_config], [[], [], []])
  product.features = ['billing', 'affiliate']
  const results = await Promise.all([reconcileModules(db), reconcileModules(db)])
  assert.deepEqual(results, [{ billingSeeded: true, referralsBackfilled: 2, remainingReferrals: 0 }, idle])
  const data = await snapshot(db)
  assert.deepEqual(data.plans.map(p => p.sort_order).sort(), [0, 1, 2])
  assert.equal(new Set(data.referrals.map(r => r.code)).size, 2)
  assert(data.referrals.every(r => /^[A-F0-9]{16}$/.test(String(r.code)) && r.invited_by === null))
  assert.equal((await execute('actions/billing.checkout', { planId: 'spark' }, headers)).status, 200)
  await db.atomic([
    { query: sql`DELETE FROM app_config WHERE key='module:billing:seeded'`, expected: 1 },
    { query: sql`UPDATE plans SET price=987 WHERE id='spark'`, expected: 1 },
    { query: sql`DELETE FROM plans WHERE id <> 'spark'`, expected: 2 },
  ])
  assert.deepEqual(await reconcileModules(db), idle)
  const custom = await snapshot(db)
  assert.deepEqual(custom.plans.map(p => p.price), [987])
  assert.deepEqual(custom.referrals, data.referrals)
  assert.equal(custom.app_config.find(c => c.key === 'module:billing:seeded')?.value_json, 'true')
  await db.atomic([{ query: sql`DELETE FROM plans`, expected: 1 }])
  assert.deepEqual(await reconcileModules(db), idle)
  assert.deepEqual((await snapshot(db)).plans, [])
})

test('旧版快照兼容，历史表只允许受管行，重新安装后复核类型和归属', { skip: !enabled('affiliate') || !enabled('billing') }, async t => {
  const { db, register } = await fixture()
  const target = await sqliteStore(':memory:')
  t.after(async () => { await db.close(); await target.close() })
  await register()
  const password = crypto.randomUUID()
  const archive = verify(await backup(db, password), password)
  delete archive.scope
  delete archive.retained
  const invalid = (retained: typeof archive.tables) =>
    assert.rejects(restore(target, { ...archive, retained }, true, false, { skipRetained: true }), /备份数据/)
  await invalid({ unknown: [] })
  await invalid({ users: [] })
  await invalid({ referrals: [{ code: {} }] })
  await invalid({ referrals: archive.tables.referrals })
  const referrals = archive.tables.referrals
  archive.tables.referrals = []
  await invalid({ referrals: [{ ...referrals[0], user_id: 'missing' }] })
  archive.tables.referrals = referrals
  await restore(target, archive, true)
  assert.deepEqual((await snapshot(target)).referrals.map(row => ({ ...row })), referrals)
})

test('显式事件按渠道入队，审计、预演、幂等重放和回滚均不追加投递', {
  skip: !enabled('support') || !enabled('showcase') || !enabled('affiliate') || !enabled('billing'),
}, async t => {
  const { db, store, register, execute } = await fixture({
    NOTIFY_WEBHOOK_URL: 'https://example.invalid/events', NOTIFY_SECRET: 'test', WECOM_WEBHOOK_URL: 'https://example.invalid',
  })
  t.after(() => db.close())
  const parent = await register()
  const state = async (headers: Record<string, string>) => (await execute('state', undefined, headers)).json()
  const ref = (await state(parent.headers)).data.referralCode
  const buyer = await register({ ...other, ref })
  const deliveries = async () => (await read(store)).deliveries
  const ticket = { subject: '测试', body: '正文' }
  const headers = { ...buyer.headers, 'idempotency-key': crypto.randomUUID() }
  assert.equal((await execute('actions/ticket.open', ticket, { ...headers, 'x-preview': 'true' })).status, 200)
  await write(store, async () => {}, s => record(s, buyer.user.id, 'ticket.open'))
  assert.equal((await deliveries()).length, 4)
  for (let i = 0; i < 2; i++) assert.equal((await execute('actions/ticket.open', ticket, headers)).status, 200)
  const { orderId } = await (await execute('actions/submission.create',
    { title: '展示', body: '简介', url: 'https://example.org' }, buyer.headers)).json()
  assert.ok(orderId)
  const settle = (phase: 'paid' | 'refunded', abort = false) => write(store, q => q.settlement(sql`id=${orderId}`), s => {
    const order = s.domain.orders[0]
    if (phase === 'paid') pay(s.domain, order, Date.now(), 'receipt')
    else refund(s.domain, order, Date.now())
    if (abort) throw Error('取消结算')
    return s.domain.events
  })
  await assert.rejects(settle('paid', true), /取消结算/)
  assert.equal((await read(store)).domain.orders[0].status, 'pending')
  assert.equal((await deliveries()).length, 8)
  assert.deepEqual(await settle('paid'), [])
  await settle('paid')
  assert.equal((await execute('actions/affiliate.withdraw', { amount: 100, account: 'test' }, parent.headers)).status, 200)
  await assert.rejects(settle('refunded', true), /取消结算/)
  assert.equal((await read(store)).domain.orders[0].status, 'paid')
  await settle('refunded')
  await settle('refunded')
  await settle('paid')
  const rows = await deliveries()
  const saved = await snapshot(db)
  const events = new Map(rows.map(row => [row.payload!.eventId, row.payload!]))
  assert.equal(events.size, 7)
  const entities = new Map([
    ['affiliate.withdraw', saved.withdrawals[0]], ['submission.create', saved.submissions[0]],
    ['ticket.open', saved.tickets[0]], ['order.paid', saved.orders[0]], ['order.refunded', saved.orders[0]],
  ])
  for (const row of rows) {
    const event = row.payload!
    assert.equal(event.eventType, row.operation)
    const { facts: _chatOnly, ...envelope } = event
    const { facts: _otherChat, ...sameEvent } = events.get(event.eventId)!
    assert.deepEqual(envelope, sameEvent)
    if (row.channel === 'webhook') assert.equal(event.facts, undefined)
    else if (event.eventType === 'order.paid' || event.eventType === 'order.refunded') {
      assert.deepEqual(event.facts, { amount: saved.orders[0].amount, currency:'USD', actorId:buyer.user.id, actorRole:'customer' })
    } else if (event.eventType === 'affiliate.withdraw') {
      assert.deepEqual(event.facts, { amount:100, currency:'USD', actorId:parent.user.id })
    }
    const entity = entities.get(row.operation)
    if (entity) {
      assert.equal(event.workspaceId, entity.workspace_id)
      assert.equal(event.aggregateId, entity.id)
    }
  }
  for (const channel of ['webhook', 'wecom']) {
    assert.deepEqual(rows.filter(d => d.channel === channel).map(d => d.operation).sort(),
      ['affiliate.withdraw', 'auth.register', 'auth.register', 'order.paid', 'order.refunded', 'submission.create', 'ticket.open'])
  }
  assert.ok(!('events' in (await state(buyer.headers)).data))
})

test('截取个人历史后仍按所有记录计算余额、预占、返佣和七日趋势', {
  skip: !enabled('ai') || !enabled('billing') || !enabled('affiliate'),
}, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const userId = member.user.id
  const now = Date.now()
  await write(db, async () => {}, s => {
    const d = s.domain
    for (let i = 0; i < 110; i++) {
      const item = { id: String(i), userId, createdAt: now - i }
      d.ledger.push({ ...item, amount: 1, type: 'grant', reason: '测试', sourceId: item.id })
      d.batches.push({ ...item, id: 'batch-' + i, remaining: 1, spent: 0, expiresAt: i === 109 ? now - 1 : undefined })
      d.timeline.push({ ...item, body: '事件' })
      d.withdrawals.push({ ...item, amount: 10, status: 'rejected', account: '账户' })
      if (enabled('support')) d.tickets.push({ ...item, subject: '主题', status: 'open', messages: Array.from({ length: i === 0 || i === 109 ? 55 : 1 },
        (_, j) => ({ userId, body: '消息' + j, createdAt: now + j })) })
      d.outbox.push({ ...item, read: false, title: '通知', body: '内容' })
      d.orders.push({ ...item, planId: 'spark', credits: 0, amount: 100, interval: 'once',
        status: 'paid', paidAt: now, commission: { amount: 10, userId: owner.user.id, availableAt: now - 1 } })
      if (enabled('showcase')) d.submissions.push({ ...item, orderId: item.id, title: '项目', body: '简介', url: 'https://example.org', status: 'pending' })
      d.tasks.push({ ...item, kind: 'image', cost: 4, prompt: '图', style: 'ink', holds: [],
        status: i === 109 ? 'pending' : 'failed' })
    }
    d.tasks.push({ ...d.tasks[0], id: 'chat', conversationId: 'thread', createdAt: now + 1 })
  })
  const data = (await (await execute('state', undefined, member.headers)).json()).data
  const keys = ['orders', 'tasks', 'notifications', 'timeline', 'ledger', 'withdrawals']
  if (enabled('showcase')) keys.push('submissions')
  if (enabled('support')) keys.push('tickets')
  for (const key of keys) {
    assert.equal(data[key].length, 20)
    assert.equal(data.hasMore[key], true)
    const op = 'actions/my.' + key
    const page = async (offset: number, limit: number) => (await execute(op, { offset, limit }, member.headers)).json()
    const first = await page(0, 100), next = await page(100, 20)
    // 注册各生成一条通知、时间线和赠送流水，未落账的到期批次再增加一条流水。
    const counts: Record<string, number> = { notifications: 111, timeline: 111, ledger: 112 }
    assert.equal(first.total, counts[key] ?? 110)
    assert.equal(next.total, first.total)
    const rows = [...first.items, ...next.items]
    assert.equal(rows.length, first.total)
    assert.equal(new Set(rows.map(r => r.id)).size, rows.length)
    assert.deepEqual(rows.slice(0, 20).map(r => r.id), data[key].map((r: { id: string }) => r.id))
    assert(rows.every(r => r.userId === userId))
    assert.deepEqual((await page(first.total, 10)).items, [])
    assert.equal((await execute(op, { userId }, owner.headers)).status, 400)
    assert.equal((await execute(op, {}, {})).status, 401)
    const others = await (await execute(op, {}, owner.headers)).json()
    assert(others.items.every((r: { userId: string }) => r.userId === owner.user.id))
    if (key === 'orders') assert(!JSON.stringify(rows).includes('commission'))
    if (key === 'ledger') assert.equal(rows.filter(r => r.type === 'expire').length, 1)
    if (key === 'tasks') assert(!rows.some(r => r.conversationId))
    if (key === 'tickets') {
      assert.equal(data.tickets[0].hasEarlier, true)
      for (const ticket of [rows[0], rows.at(-1)]) {
        assert.equal(ticket.messages.length, 55)
        assert.equal(ticket.messages[0].body, '消息0')
        assert.equal(ticket.messages.at(-1).body, '消息54')
      }
    }
  }
  assert.equal(data.balance, 139)
  assert.equal(data.reserved, 4)
  const admin = (await (await execute('state', undefined, owner.headers)).json()).data
  assert.equal(admin.affiliate.available, 1100)
  assert.deepEqual(admin.orders, [])
  assert.equal(admin.admin.overview.days.reduce((n: number, d: { orders: number }) => n + d.orders, 0), 110)
  assert.deepEqual(admin.admin.funnel, { registered: 2, generated: 0, checkout: 1, paid: 1 })
})

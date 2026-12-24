import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from 'drizzle-orm'
import { enabled } from '../product.ts'
import { day } from '../domain/model.ts'
import { fixture, fixtureDb, other } from './fixtures.ts'
import { access } from './db/repo.ts'
import { signupCohorts } from './db/business-insights.ts'
import { validTimelineContext } from '../contracts/timeline.ts'
import { restore, snapshot } from './backup.ts'

async function fixtureFor(t: { after: (f: () => unknown) => void }) {
  if (process.env.TENON_INSIGHTS_D1 === '1') {
    const { getPlatformProxy } = await import('wrangler')
    const proxy = await getPlatformProxy<{ DB: import('@cloudflare/workers-types').D1Database }>({
      persist: false,
      remoteBindings: false,
      envFiles: [],
    })
    t.after(() => proxy.dispose())
    const { openD1 } = await import('./db/runtime.ts')
    return fixtureDb(await openD1(proxy.env.DB, 'sandbox'), { TENON_SANDBOX: 'true' })
  }
  const f = await fixture()
  t.after(() => f.db.close())
  return f
}
test('台账只读、按状态分页；服务器记录支付、订阅和结构化时间线', { skip: !enabled('billing') }, async (t) => {
  const { db, register, execute } = await fixtureFor(t)
  const owner = await register(),
    buyer = await register(other)
  const call = async (name: string, args: object = {}, headers: Record<string, string> = owner.headers) => {
    const res = await execute('actions/' + name, args, headers)
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json()))
    return res.json()
  }
  for (const name of ['billing.creditLedger', 'billing.subscriptions', 'billing.signupCohorts']) {
    assert.equal((await execute('actions/' + name, {}, {})).status, 401)
    assert.equal((await execute('actions/' + name, {}, buyer.headers)).status, 403)
  }
  const role = await call('role.save', { name: '订阅只读', scopes: ['billing.subscriptions', 'admin.timeline'] })
  const assigned = await call('role.assign', { ...role, userId: buyer.user.id, assigned: true })
  assert.equal((await execute('actions/billing.subscriptions', {}, buyer.headers)).status, 200)
  assert.equal((await execute('actions/billing.creditLedger', {}, buyer.headers)).status, 403)
  if (enabled('agents')) {
    assert.equal(
      (
        await execute(
          'actions/agent.create',
          { name: 'No-machine-register', scopes: ['billing.subscriptions'] },
          buyer.headers,
        )
      ).status,
      400,
    )
    const { token } = await call(
      'agent.create',
      { name: 'timeline reader', scopes: ['admin.timeline'] },
      buyer.headers,
    )
    const ops = await (await execute('operations', undefined, { authorization: 'Bearer ' + token })).json()
    assert.ok(ops.every((op: { browserOnly?: boolean }) => !op.browserOnly))
    assert.equal(
      (await execute('actions/billing.subscriptions', {}, { authorization: 'Bearer ' + token })).status,
      403,
    )
  }
  const order = await call('billing.checkout', { planId: 'studio-month' }, buyer.headers)
  await call('billing.pay', { orderId: order.orderId }, buyer.headers)
  const sub = (await call('billing.subscriptions', { status: 'active', userId: buyer.user.id })).items[0]
  assert.equal(sub.status, 'active')
  assert.equal(sub.planId, 'studio-month')
  assert.equal(sub.userId, buyer.user.id)
  assert.ok(!['stripeId', 'email', 'checkout', 'reference', 'invoiceId'].some((key) => key in sub))
  await call('billing.cancel', {}, buyer.headers)
  const ending = await call('billing.subscriptions', { status: 'ending', query: sub.id })
  assert.equal(ending.total, 1)
  assert.equal(ending.items[0].expiresAt, sub.expiresAt)
  assert.deepEqual(await call('billing.subscriptions', { status: 'ending', query: sub.id, offset: 1 }), {
    total: 1,
    items: [],
  })
  const entries = (await call('billing.creditLedger', { status: 'grant', query: order.orderId })).items
  assert.equal(entries.length, 1)
  assert.equal(entries[0].evidence, 'posted')
  assert.equal(entries[0].userId, buyer.user.id)
  assert.ok(entries[0].amount > 0)
  const events = await call('admin.timeline', { userId: buyer.user.id, query: 'order.paid' })
  assert.equal(events.total, 1)
  assert.deepEqual(events.items[0].context, { kind: 'order.paid', resourceId: order.orderId })
  assert.equal((await call('admin.timeline', { userId: owner.user.id, query: order.orderId })).total, 0)
  const delegated = await call('admin.timeline', { userId: buyer.user.id, query: 'order.paid' }, buyer.headers)
  assert.deepEqual(delegated.items[0].context, { kind: 'order.paid' })
  assert.equal(
    (await call('admin.timeline', { userId: buyer.user.id, query: order.orderId }, buyer.headers)).total,
    0,
  )
  await call('role.assign', { id: role.id, revision: assigned.revision, userId: buyer.user.id, assigned: false })
  assert.equal((await execute('actions/billing.subscriptions', {}, buyer.headers)).status, 403)
  const historical = await snapshot(db)
  assert.ok(
    historical.timeline_events.some(
      (r) => r.context_json && JSON.parse(String(r.context_json)).kind === 'account.signup',
    ),
  )
  assert.ok(!validTimelineContext({ kind: 'account.signup', rawIp: 'x' }))
  assert.ok(!validTimelineContext({ kind: 'missing' }))
  // The next read must not materialize expiration as a side effect.
  await db.atomic([
    { expected: 1, query: sql`UPDATE credit_batches SET expires_at=1 WHERE order_id=${order.orderId}` },
  ])
  const before = await snapshot(db)
  const projected = await call('billing.creditLedger', { status: 'expire', userId: buyer.user.id })
  assert.equal(projected.items.length, 1)
  assert.equal(projected.items[0].evidence, 'effective')
  assert.ok(projected.items[0].amount < 0)
  assert.deepEqual((await snapshot(db)).credit_ledger, before.credit_ledger)
  assert.deepEqual(await call('billing.creditLedger', { query: '_%' }), { total: 0, items: [] })
})

test(
  '注册同期群按账户相同观察窗去重，退款不改写历史转化，未满窗口不作失败',
  { skip: !enabled('billing') },
  async (t) => {
    const { db, register, execute } = await fixtureFor(t)
    const owner = await register(),
      buyer = await register(other)
    const start = Date.parse('2026-01-02T00:00:00+08:00'),
      now = start + 8 * day
    const call = async (name: string, args: object, headers: Record<string, string>) => {
      const res = await execute('actions/' + name, args, headers)
      assert.equal(res.status, 200, JSON.stringify(await res.clone().json()))
      return res.json()
    }
    const ord = await call('billing.checkout', { planId: 'studio-month' }, buyer.headers)
    await call('billing.pay', { orderId: ord.orderId }, buyer.headers)
    const once = await call('billing.checkout', { planId: 'spark' }, buyer.headers)
    await call('billing.pay', { orderId: once.orderId }, buyer.headers)
    await db.atomic([
      { expected: 1, query: sql`UPDATE users SET created_at=${start} WHERE id=${buyer.user.id}` },
      { expected: 1, query: sql`UPDATE users SET created_at=${start + 2 * day} WHERE id=${owner.user.id}` },
      {
        expected: 1,
        query: sql`UPDATE orders SET created_at=${start + 1},paid_at=${start + 2},refunded_at=${start + 4 * day},status='refunded' WHERE id=${ord.orderId}`,
      },
      {
        expected: 1,
        query: sql`UPDATE orders SET created_at=${start + 6},paid_at=${start + 7 * day},refunded_at=NULL WHERE id=${once.orderId}`,
      },
    ])
    const data = { start: '2026-01-02', end: '2026-01-04', zone: 'Asia/Shanghai', days: 7 }
    const report = () => access(db, (r) => signupCohorts(r, data, now))
    const result = await report()
    assert.deepEqual(result.cohorts, [
      {
        signupDate: '2026-01-04',
        registered: 1,
        eligible: 0,
        checkout: 0,
        paid: 0,
        subscribed: 0,
        retained: 0,
        consumed: 0,
      },
      {
        signupDate: '2026-01-02',
        registered: 1,
        eligible: 1,
        checkout: 1,
        paid: 1,
        subscribed: 1,
        retained: 0,
        consumed: 0,
      },
    ])
    await db.atomic([
      { expected: 1, query: sql`UPDATE orders SET refunded_at=${start + 7 * day} WHERE id=${ord.orderId}` },
    ])
    assert.equal((await report()).cohorts[1].retained, 1)
    assert.equal(
      (await execute('actions/billing.signupCohorts', { ...data, days: 14 }, owner.headers)).status,
      400,
    )
    assert.equal(
      (await execute('actions/billing.signupCohorts', { ...data, end: '2026-12-25' }, owner.headers)).status,
      400,
    )
    assert.equal(
      (await call('billing.signupCohorts', { ...data, start: '2025-01-01', end: '2025-01-01' }, owner.headers))
        .cohorts.length,
      0,
    )
  },
)

test('兼容缺少结构字段的旧时间线，损坏的新备份拒绝恢复', async (t) => {
  const { db, register } = await fixture()
  t.after(() => db.close())
  await register()
  const tables = await snapshot(db),
    { sqliteStore } = await import('./local.ts'),
    fresh = await sqliteStore(':memory:')
  t.after(() => fresh.close())
  for (const row of tables.timeline_events) delete row.context_json
  const archive = { createdAt: Date.now(), mode: 'sandbox' as const, version: 2, tables }
  await assert.rejects(restore(fresh, archive, true))
  tables.schema_migrations = tables.schema_migrations.filter((m) => m.id !== '0050_timeline_context')
  await restore(fresh, archive, true)
  for (const row of (await snapshot(fresh)).timeline_events) assert.equal(row.context_json, null)
})

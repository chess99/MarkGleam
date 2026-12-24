import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import type { D1Database } from '@cloudflare/workers-types'
import { enabled } from '../product.ts'
import { access } from './db/repo.ts'
import { createApi } from './api.ts'
import { openD1, type RelationalDb } from './db/runtime.ts'
import { sqliteStore } from './local.ts'
import { origin, person, other } from './fixtures.ts'
import { createHmac } from 'node:crypto'

for (const backend of ['sqlite','local-d1']) test(backend + '：管理员退款跨会话、商户核对与并发丢包恢复', {
  skip: !enabled('billing'),
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'tenon-stripe-'))
  const proxy = backend === 'local-d1' ? await (await import('wrangler')).getPlatformProxy<{ DB: D1Database }>(
    { persist: false, remoteBindings: false, envFiles: [] }) : undefined
  const open = async () => proxy ? openD1(proxy.env.DB, 'production') : sqliteStore(dir, 'production')
  const close = async (db: RelationalDb) => { if ('close' in db) await (db as Awaited<ReturnType<typeof sqliteStore>>).close() }
  let db = await open()
  t.after(async () => { await close(db); await proxy?.dispose(); rmSync(dir, { recursive: true, force: true }) })
  const env = { BETTER_AUTH_SECRET:crypto.randomUUID()+crypto.randomUUID(), APP_URL: origin, STRIPE_SECRET_KEY: 'synthetic-key', STRIPE_WEBHOOK_SECRET: 'fixture-hook', PAYMENT_TEST_MODE: 'true' }
  let api = createApi(db, env)
  const send = (path: string, body: object, headers: Record<string,string> = {}) => api(new Request(origin + '/api/' + path,
    { method: 'POST', headers: { origin, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), ...headers },
      body: JSON.stringify(body) }))
  const reg = async (data: typeof person) => {
    const res = await send('auth/register', data)
    assert.equal(res.status, 200)
    return { cookie: res.headers.get('set-cookie')!.split(';')[0] }
  }
  const operator = await reg(person), buyer = await reg(other)
  await db.atomic([{ query: sql`UPDATE users SET verified=1,role='admin' WHERE email=${person.email}`, expected: 1 },
    { query: sql`UPDATE users SET verified=1 WHERE email=${other.email}`, expected: 1 }])
  const order = await send('actions/billing.checkout', { planId: 'spark' }, buyer)
  assert.equal(order.status, 200)
  const { orderId } = await order.json()
  const refund = (action: string, headers = operator, extra = {}) => send('payments/stripe/refund',
    { orderId, action, ...(action === 'submit' && { period: 'keep' }), ...extra }, headers)
  let mode: 'none' | 'pending' | 'succeeded' | 'failed' | 'partial' = 'none'
  let mismatch = '', posts = 0, reads = 0, attempted = ''
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const u = new URL(url), base = { livemode: false, currency: 'usd' }
    assert.equal(u.origin, 'https://api.stripe.com')
    assert.equal(new Headers(opts.headers).get('authorization'), 'Bearer synthetic-key')
    if (u.pathname === '/v1/checkout/sessions' && opts.method === 'POST')
      return Response.json({ id: 'cs_test', url: 'https://checkout.stripe.com/fixture' })
    if (u.pathname === '/v1/refunds' && opts.method === 'POST') {
      posts++
      assert.equal((opts.body as URLSearchParams).get('amount'), '900')
      assert.equal((opts.body as URLSearchParams).get('payment_intent'), 'pi_test')
      attempted = new Headers(opts.headers).get('idempotency-key')!
      assert.ok(attempted)
      throw new Error('synthetic lost response')
    }
    assert.equal(opts.method, 'GET')
    reads++
    if (u.pathname === '/v1/account') return Response.json({ id: mismatch === 'account' ? 'acct_other' : 'acct_test' })
    if (u.pathname === '/v1/checkout/sessions/cs_test') return Response.json({ ...base,
      id: 'cs_test', mode: 'payment', payment_status: 'paid', amount_total: mismatch === 'amount' ? 899 : 900,
      client_reference_id: mismatch === 'order' ? 'different' : orderId, payment_intent: 'pi_test' })
    if (u.pathname === '/v1/payment_intents/pi_test') return Response.json({ ...base, id: 'pi_test', status: 'succeeded',
      amount:900, amount_received: 900, latest_charge: { ...base, id: 'ch_test', paid: true, captured: true, amount: 900, amount_captured: 900,
        currency: mismatch === 'currency' ? 'eur' : 'usd', payment_intent: mismatch === 'pi' ? 'pi_other' : 'pi_test',
        amount_refunded: mode === 'succeeded' || mode === 'pending' ? 900 : mode === 'partial' ? 450 : 0,
        refunded: mode === 'succeeded' || mode === 'pending' } })
    assert.equal(u.pathname, '/v1/refunds')
    assert.equal(u.searchParams.get('payment_intent'), 'pi_test')
    return Response.json({ object: 'list', has_more: false, data: mode === 'none' ? [] : [{
      currency: 'usd', id: 're_test', amount: mode === 'partial' ? 450 : 900, payment_intent: 'pi_test',
      charge: mismatch === 'charge' ? 'ch_other' : 'ch_test', status: mode === 'partial' ? 'succeeded' : mode }] })
  })
  t.after(() => mock.mock.restore())
  assert.equal((await send('payments/stripe/session', { orderId }, buyer)).status, 200)
  const hook = (type: string, data: object) => {
    const event = { type, livemode: false, data: { object: data } }, ts = Math.floor(Date.now() / 1000)
    const sig = createHmac('sha256', env.STRIPE_WEBHOOK_SECRET).update(ts + '.' + JSON.stringify(event)).digest('hex')
    return send('payments/stripe/webhook', event, { 'stripe-signature': 't=' + ts + ',v1=' + sig })
  }
  assert.equal((await hook('checkout.session.completed', { ...{ id: 'cs_test', mode: 'payment', payment_status: 'paid', currency: 'usd' },
    client_reference_id: orderId, amount_total: 900, payment_intent: 'pi_test' })).status, 200)
  for (const [headers, status] of [[{},401],[buyer,403],[{...operator,authorization:'Bearer synthetic'},403],
    [{...operator,origin:'https://other.invalid'},403]] as const)
    assert.equal((await send('payments/stripe/refund', { action:'submit',orderId,period:'keep' }, headers)).status, status)
  assert.equal((await refund('submit', operator, { amount: 99 })).status, 400)
  assert.equal((await refund('record')).status, 200)
  assert.equal(reads, 0)
  assert.equal((await (await refund('check')).json()).state, 'none')
  for (mismatch of ['order','amount','currency','pi','account']) assert.equal((await refund('submit')).status, 409)
  mismatch = ''
  assert.equal(posts, 0)
  const results = await Promise.all([refund('submit'),refund('submit'),refund('submit')])
  for (const r of results) { assert.equal(r.status, 200); assert.equal((await r.json()).state, 'unknown') }
  assert.equal(posts, 1)
  await close(db); db = await open(); api = createApi(db, env)
  const durable = (await (await refund('record')).json())
  assert.equal(durable.state, 'unknown')
  assert(!JSON.stringify(durable).includes(attempted))
  const still = await (await refund('submit')).json()
  assert.equal(still.state, 'unknown'); assert.equal(posts, 1)
  for (mode of ['pending','partial','failed'] as const) {
    const unchanged = await (await refund('submit')).json()
    assert.equal(unchanged.state, mode)
    assert.equal(unchanged.local, 'paid')
    assert.equal(unchanged.effects, undefined)
  }
  mismatch = 'charge'
  assert.equal((await refund('submit')).status, 409)
  mismatch = ''; mode = 'pending'
  const notice = () => hook('charge.refunded', { payment_intent: 'pi_test', refunded: true, amount_refunded: 900, amount: 900 })
  assert.equal((await notice()).status, 200)
  assert.equal((await (await refund('record')).json()).local, 'paid')
  mode = 'succeeded'
  assert.equal((await notice()).status, 200)
  assert.equal((await notice()).status, 200)
  const done = await (await refund('submit')).json()
  assert.equal(done.local, 'refunded'); assert.equal(done.state, 'succeeded')
  assert.equal(done.effects.credits, 100); assert.equal(done.refundId, 're_test'); assert.equal(posts, 1)
  const ledger = await access(db, tx => tx.rows(sql`SELECT amount FROM credit_ledger WHERE source_id=${orderId} AND type='refund'`))
  assert.deepEqual(ledger.map(r => r.amount), [-100])
  const audit = await access(db, tx => tx.rows(sql`SELECT role_change_json FROM audit_logs WHERE operation LIKE 'stripe.refund.%'`))
  assert(audit.some(r => JSON.parse(String(r.role_change_json)).channel === 'succeeded'))
  for (const [path, actor] of [['billing.order',buyer],['my.orders',buyer],['billing.orders',operator]] as const) {
    const data = await (await send('actions/' + path, path === 'my.orders' ? {} : {orderId}, actor)).text()
    for (const secret of ['stripeRefund','pi_test','acct_test','re_test','ch_test',attempted]) assert(!data.includes(secret))
  }
})

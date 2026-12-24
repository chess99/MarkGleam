import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { D1Database } from '@cloudflare/workers-types'
import { sql, type SQL } from 'drizzle-orm'
import { Pool } from 'pg'
import { enabled } from '../product.ts'
import { createApi } from './api.ts'
import { access } from './db/repo.ts'
import { openD1, sqliteQuery, type RelationalDb } from './db/runtime.ts'
import { openPostgres } from './db/runtime.node.ts'
import { sqliteStore } from './local.ts'

const origin = 'https://localhost'
const skip = !enabled('billing') && '需要计费模块'
const parallel = <T>(n: number, start: (i: number) => Promise<T>) =>
  Promise.all(Array.from({ length: n }, (_, i) => start(i)))

async function stress(t: TestContext, db: RelationalDb, instances?: ReturnType<typeof createApi>[]) {
  let batches = 0, metaReads = 0
  let beforeBatch: (() => Promise<void>) | undefined
  const api = createApi(db.kind !== 'd1' ? db : {
    ...db,
    rows(query) {
      if (/tenon_meta/i.test(sqliteQuery(query).sql)) metaReads++
      return db.rows(query)
    },
    async atomic(writes) {
      batches++
      const inject = beforeBatch
      beforeBatch = undefined
      await inject?.()
      return db.atomic(writes)
    },
  }, { TENON_SANDBOX: 'true' })
  const rows = (query: SQL) => access(db, repo => repo.rows(query))
  const stamp = async () => (await rows(sql`SELECT updated_at FROM tenon_meta WHERE id=1`))[0].updated_at
  const versions = async () => new Map((await rows(sql`SELECT owner_user_id,version FROM workspaces`))
    .map(row => [row.owner_user_id, Number(row.version)]))
  async function register(ref?: string) {
    const email = crypto.randomUUID() + '@example.org'
    const headers = { origin, 'content-type': 'application/json', cookie: '' }
    const request = (path: string, input?: object, handle = api) => handle(new Request(origin + '/api/' + path, {
      headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
      method: input ? 'POST' : 'GET', body: JSON.stringify(input),
    }), email)
    const res = await request('auth/register', { email, name: '压测', password: crypto.randomUUID(), ref })
    assert.equal(res.status, 200)
    const id: string = (await res.json()).user.id
    headers.cookie = res.headers.get('set-cookie')!.split(';')[0]
    const send = (name: string, input: object, handle = api) => request('actions/' + name, input, handle)
    return {
      id, send,
      async ok(name: string, input: object) {
        const response = await send(name, input)
        assert.equal(response.status, 200)
        return response.json()
      },
      async state() {
        const response = await request('state')
        assert.equal(response.status, 200)
        return (await response.json()).data
      },
    }
  }
  async function outcomes(results: Response[], expected: number, message: string) {
    assert.equal(results.filter(r => r.status === 200).length, expected)
    for (const r of results) if (r.status !== 200) {
      assert.equal(r.status, 409)
      assert.equal((await r.json()).error, message)
    }
  }
  const admin = await register()
  const initial = await stamp()
  await admin.ok('billing.settings', { signupCredits: 0, signupDays: 30, submissionPrice: 500 })
  if (db.kind === 'd1') assert.notEqual(await stamp(), initial)
  const job = { kind: 'image', prompt: '星空' }
  async function reserve(t: TestContext, handles: ReturnType<typeof createApi>[]) {
    const client = await register()
    await admin.ok('credits.grant', { userId: client.id, amount: 40 })
    const start = performance.now()
    const responses = await parallel(50, i => client.send('ai.create', job, handles[i % handles.length]))
    const ms = Math.round(performance.now() - start)
    await outcomes(responses, 10, '积分不足')
    t.diagnostic(`${db.kind} ${handles.length} 实例 50 并发 ${ms} ms，成功 10，积分不足 409 × 40`)
    const data = await client.state()
    assert.equal(data.balance, 0)
    assert.equal(data.reserved, 40)
    const [wallet] = await rows(sql`SELECT
      (SELECT SUM(amount) FROM credit_ledger WHERE user_id=${client.id}) AS net,
      (SELECT SUM(remaining) FROM credit_batches WHERE user_id=${client.id}) AS remaining,
      (SELECT MIN(remaining) FROM credit_batches WHERE user_id=${client.id}) AS minimum,
      (SELECT SUM(amount) FROM task_holds h JOIN tasks t ON t.id=h.task_id WHERE t.user_id=${client.id}) AS held,
      (SELECT COUNT(*) FROM tasks WHERE user_id=${client.id} AND status='pending') AS tasks`)
    assert.deepEqual([wallet.net, wallet.remaining, wallet.minimum, wallet.held, wallet.tasks].map(Number), [0, 0, 0, 40, 10])
  }
  if (enabled('ai')) await t.test('50 并发预占同一钱包', t => reserve(t, [api]))
  if (instances && enabled('ai')) await t.test('8 个独立实例共用 D1，50 并发预占同一钱包', t => reserve(t, instances))

  const buyer = await register(enabled('affiliate') ? (await admin.state()).referralCode : undefined)
  const order = { orderId: (await buyer.ok('billing.checkout', { planId: 'spark' })).orderId }
  await t.test('20 个独立幂等键确认同一订单，只入账和返佣一次', async () => {
    const before = await versions(), meta = await stamp()
    await outcomes(await parallel(20, () => buyer.send('billing.pay', order)), 1, '订单已结算')
    if (db.kind === 'd1') {
      const after = await versions()
      for (const id of enabled('affiliate') ? [buyer.id, admin.id] : [buyer.id]) assert.equal(after.get(id), before.get(id)! + 1)
      assert.equal(await stamp(), meta)
    }
    const paid = await rows(sql`SELECT status,commission_json FROM orders WHERE id=${order.orderId}`)
    assert.equal(paid.length, 1)
    assert.equal(paid[0].status, 'paid')
    if (enabled('affiliate')) {
      const commission = JSON.parse(String(paid[0].commission_json))
      assert.equal(commission.userId, admin.id)
      assert.equal(commission.amount, 180)
      assert.equal((await admin.state()).affiliate.available, 180)
    } else assert.equal(paid[0].commission_json, null)
    assert.equal((await buyer.state()).balance, 100)
    assert.equal((await rows(sql`SELECT id FROM credit_batches WHERE order_id=${order.orderId}`)).length, 1)
    assert.equal((await rows(sql`SELECT id FROM credit_ledger WHERE source_id=${order.orderId}
      AND type='grant' AND amount=100`)).length, 1)
  })

  if (enabled('ai')) await t.test('全额退款与成功、失败结算并发，每个预占只结算一次', async () => {
    const jobs = await parallel(6, () => buyer.ok('ai.create', job))
    assert.equal((await buyer.state()).reserved, 24)
    const [refund, finishes] = await Promise.all([
      admin.send('billing.refund', order),
      Promise.all(jobs.map(({ taskId }, i) => buyer.send('ai.finish', { taskId, success: i % 2 === 0 }))),
    ])
    assert.equal(refund.status, 200)
    const tasks = await rows(sql`SELECT id,status FROM tasks WHERE user_id=${buyer.id}`)
    const ledger = await rows(sql`SELECT type,amount,source_id FROM credit_ledger WHERE user_id=${buyer.id}`)
    const spent = 4 * tasks.filter(v => v.status === 'succeeded').length
    assert.equal(tasks.length, jobs.length)
    for (const [i, { taskId }] of jobs.entries()) {
      const success = finishes[i].status === 200 && i % 2 === 0
      if (finishes[i].status !== 200) await outcomes([finishes[i]], 0, '任务已经结束')
      assert.equal(tasks.find(v => v.id === taskId)?.status, success ? 'succeeded' : 'failed')
      const entries = ledger.filter(v => v.source_id === taskId)
      assert.equal(entries.length, 2)
      assert(entries.some(v => v.type === 'reserve' && v.amount === -4))
      assert(entries.some(v => success ? v.type === 'consume' && v.amount === 0 : v.type === 'release' && v.amount === 4))
    }
    assert.deepEqual(ledger.filter(v => v.type === 'refund').map(v => v.amount), [-100])
    assert.equal(ledger.reduce((n, v) => n + Number(v.amount), 0), 0 - spent)
    const [batch] = await rows(sql`SELECT remaining,spent,refunded FROM credit_batches WHERE order_id=${order.orderId}`)
    assert.equal(batch.remaining, 0)
    assert.equal(batch.spent, spent)
    assert.equal(Boolean(batch.refunded), true)
    const data = await buyer.state()
    assert.equal(data.orders[0].status, 'refunded')
    assert.equal(data.reserved, 0)
    assert.equal(data.balance, 0 - spent)
    if (enabled('affiliate')) assert.equal((await admin.state()).affiliate.available, 0)
  })

  await t.test('30 个账户争抢 5 次兑换名额', async () => {
    const code = await admin.ok('redeem.create', { limit: 5, amount: 17, days: 1 })
    const accounts = []
    for (let i = 0; i < 30; i++) accounts.push(await register())
    const meta = await stamp(), before = await versions()
    const responses = await Promise.all(accounts.map(a => a.send('credits.redeem', code)))
    await outcomes(responses, 5, '兑换码已失效')
    const winners = accounts.filter((_, i) => responses[i].ok).map(a => a.id).sort()
    if (db.kind === 'd1') {
      assert.equal(await stamp(), meta)
      const after = await versions()
      for (const { id } of accounts) assert.equal(after.get(id), before.get(id)! + Number(winners.includes(id)))
    }
    assert.equal((await rows(sql`SELECT used_count FROM redeem_codes WHERE code=${code.code}`))[0].used_count, 5)
    const claims = await rows(sql`SELECT user_id FROM redeem_claims WHERE code=${code.code}`)
    assert.deepEqual(claims.map(v => v.user_id).sort(), winners)
    const ids = sql.join(accounts.map(a => sql`${a.id}`), sql`,`)
    for (const result of [
      await rows(sql`SELECT user_id,amount FROM credit_ledger WHERE user_id IN (${ids})`),
      await rows(sql`SELECT user_id,remaining AS amount FROM credit_batches WHERE user_id IN (${ids})`),
    ]) {
      assert.deepEqual(result.map(v => v.user_id).sort(), winners)
      assert(result.every(v => v.amount === 17))
    }
  })

  await t.test('未命名新批次默认按账户限领，试用接受并发仅入账一次', async () => {
    const a = await register(), b = await register()
    const { codes } = await admin.ok('redeem.create', { amount: 4, count: 2, limit: 2, days: 7 })
    const handles = instances ?? [api]
    const claims = await Promise.all(codes.map((code: string, i: number) =>
      a.send('credits.redeem', { code }, handles[i % handles.length])))
    assert.deepEqual(claims.map(r => r.status).sort(), [200, 409])
    const grant = await admin.ok('trial.invite', { userId: b.id, planId: 'studio-month', memberDays: 3 })
    const accept = { id: grant.trialId }
    const outcomes = await Promise.all([0, 1].map(i => b.send('trial.accept', accept, handles[i % handles.length])))
    assert.deepEqual(outcomes.map(r => r.status).sort(), [200, 409])
    assert.equal((await b.state()).membership.source, 'trial')
    assert.equal((await b.state()).balance, 300)
    assert.equal((await admin.ok('trial.revoke', { ...accept, userId: b.id })).recovered, 300)
    assert.equal((await b.state()).balance, 0)
  })

  await t.test('named campaign: cross-code race, scoped history, pause/resume and per-code opt-out', async () => {
    const client = await register()
    const other = await register()
    const issue = { limit: 4, amount: 17, days: 1, count: 4, campaignName: 'Audit test' }
    const { campaignId, codes } = await admin.ok('redeem.create', issue)
    const handles = instances ?? [api]
    const outcomes = await Promise.all(codes.map((code: string, i: number) =>
      client.send('credits.redeem', { code }, handles[i % handles.length])))
    assert.deepEqual(outcomes.map(r => r.status).sort(), [200, 409, 409, 409])
    for (const response of outcomes.filter(r => !r.ok)) assert.equal((await response.json()).error, '已参加该兑换活动')

    const winner = codes[outcomes.findIndex(r => r.ok)]
    const history = await admin.ok('redeem.campaignClaims', { campaignId, limit: 1, query: winner.slice(-6) })
    assert.equal(history.total, 1)
    assert.deepEqual(Object.keys(history.items[0]).sort(), ['claimedAt', 'codeSuffix', 'userId'])
    assert.equal(history.items[0].userId, client.id)
    assert.equal(history.items[0].codeSuffix, winner.slice(-6))
    assert.equal((await client.send('redeem.campaignClaims', { campaignId })).status, 403)
    assert.equal((await client.send('redeem.campaigns', {})).status, 403)
    assert.equal((await client.send('redeem.campaignState', { id: campaignId, status: 'paused' })).status, 403)
    assert.equal((await rows(sql`SELECT code FROM redeem_campaign_claims WHERE campaign_id=${campaignId}`))[0].code, winner)
    assert.equal((await client.state()).balance, 17)
    assert.equal(Number((await rows(sql`SELECT SUM(used_count) AS n FROM redeem_codes WHERE campaign_id=${campaignId}`))[0].n), 1)
    const state = { id: campaignId, status: 'paused' }
    const [before] = await rows(sql`SELECT expires_at FROM redeem_codes WHERE code=${winner}`)
    if (db.kind === 'd1') {
      beforeBatch = async () => { await admin.ok('redeem.campaignState', state) }
      assert.equal((await other.send('credits.redeem', { code: winner })).status, 409)
    } else {
      await admin.ok('redeem.campaignState', state)
      assert.equal((await other.send('credits.redeem', { code: winner })).status, 409)
    }
    assert.equal((await other.state()).balance, 0)
    assert.equal((await client.state()).balance, 17)
    const campaign = (await admin.ok('redeem.campaigns', { query: campaignId })).items[0]
    assert.deepEqual([campaign.status, Number(campaign.codeCount), Number(campaign.claimCount)], ['paused', 4, 1])
    assert.equal((await admin.ok('redeem.list', { campaignId })).total, 4)
    await admin.ok('redeem.campaignState', { id: campaignId, status: 'active' })
    await other.ok('credits.redeem', { code: winner })
    const [after] = await rows(sql`SELECT expires_at FROM redeem_codes WHERE code=${winner}`)
    assert.deepEqual(after, before)
    assert.equal((await admin.ok('redeem.campaignClaims', { campaignId, limit: 1, offset: 1 })).items.length, 1)
    const perCode = await admin.ok('redeem.create', { ...issue, campaignPolicy: 'per-code' })
    for (const code of perCode.codes.slice(0, 2)) await other.ok('credits.redeem', { code })
    assert.equal((await other.send('credits.redeem', { code: perCode.codes[0] })).status, 409)
    assert.equal((await other.state()).balance, 51)
    assert.equal((await admin.ok('redeem.campaignClaims', { campaignId: perCode.campaignId })).total, 2)
    assert.equal((await rows(sql`SELECT code FROM redeem_campaign_claims WHERE campaign_id=${perCode.campaignId}`)).length, 0)
    const member = await register()
    const namedMember = await admin.ok('redeem.create', {
      campaignName: 'Temporary member', planId: 'studio-month', memberDays: 3, days: 1, limit: 2, count: 2,
    })
    await member.ok('credits.redeem', { code: namedMember.codes[0] })
    assert.equal((await member.send('credits.redeem', { code: namedMember.codes[1] })).status, 409)
    assert.equal((await rows(sql`SELECT source FROM memberships WHERE user_id=${member.id}`))[0].source, 'code')
    assert.equal((await rows(sql`SELECT id FROM orders WHERE user_id=${member.id}`)).length, 0)
    const audit = await rows(sql`SELECT operation FROM audit_logs WHERE user_id=${admin.id}
      AND operation LIKE ${'%'+campaignId+'%'} ORDER BY operation`)
    assert.deepEqual(audit.map(row => row.operation), [
      'redeem.campaignState.' + campaignId + '.active',
      'redeem.campaignState.' + campaignId + '.paused',
      'redeem.create.' + campaignId,
    ])
  })

  await t.test('single code state, paused-claim race and idempotent scoped revocation', async () => {
    const client = await register(), other = await register()
    const issued = await admin.ok('redeem.create', { limit: 2, amount: 29, days: 5, creditDays: 2, count: 2 })
    const [code, sibling] = issued.codes as string[]
    const disable = { code, active: false }
    if (db.kind === 'd1') beforeBatch = async () => { await admin.ok('redeem.codeState', disable) }
    else await admin.ok('redeem.codeState', disable)
    assert.equal((await client.send('credits.redeem', { code })).status, 409)
    await client.ok('credits.redeem', { code: sibling })
    await admin.ok('redeem.codeState', { code, active: true })
    await other.ok('credits.redeem', { code })
    const claim = { code, userId: other.id }
    assert.equal((await client.send('redeem.revoke', claim)).status, 403)
    assert.equal((await client.send('redeem.codeClaims', { code })).status, 403)
    assert.deepEqual((await admin.ok('redeem.codeClaims', { code })).items.map((v: any) => [v.userId, v.status]), [[other.id, 'active']])
    assert.equal((await admin.send('redeem.revoke', { code, userId: client.id })).status, 404)
    const repeat = await Promise.all([admin.ok('redeem.revoke', claim), admin.ok('redeem.revoke', claim)])
    assert.deepEqual(repeat.map(v => v.recovered), [29, 29])
    assert.equal(repeat.filter(v => v.alreadyRevoked).length, 1)
    assert.equal((await other.state()).balance, 0)
    assert.equal((await client.state()).balance, 29)
    assert.equal((await admin.ok('redeem.codeClaims', { code })).items[0].status, 'revoked')
    assert.equal((await other.send('credits.redeem', { code })).status, 409)
    const ledger = await rows(sql`SELECT amount FROM credit_ledger WHERE user_id=${other.id} AND type='revoke'`)
    assert.deepEqual(ledger.map(r => Number(r.amount)), [-29])
  })

  if (enabled('ai')) await t.test('30 个独立工作区并发生成，每个钱包仅预占一次', async t => {
    await admin.ok('billing.settings', { signupCredits: 40, signupDays: 30, submissionPrice: 500 })
    const clients = []
    for (let i = 0; i < 30; i++) clients.push(await register())
    const meta = await stamp(), before = await versions()
    batches = metaReads = 0
    const start = performance.now()
    const responses = await Promise.all(clients.map(c => c.send('ai.create', job)))
    const ms = Math.round(performance.now() - start)
    await outcomes(responses, 30, '')
    t.diagnostic(`${db.kind} 跨工作区 30 并发 ${ms} ms，成功 30`)
    if (db.kind === 'd1') {
      assert.equal(metaReads, 0)
      assert.equal(batches, 30)
      assert.equal(await stamp(), meta)
      const after = await versions()
      for (const { id } of clients) assert.equal(after.get(id), before.get(id)! + 1)
    }
    const ids = sql.join(clients.map(c => sql`${c.id}`), sql`,`)
    const wallets = await rows(sql`SELECT w.owner_user_id,
      (SELECT SUM(remaining) FROM credit_batches WHERE workspace_id=w.id) AS remaining,
      (SELECT SUM(amount) FROM credit_ledger WHERE workspace_id=w.id) AS net,
      (SELECT COUNT(*) FROM credit_ledger WHERE workspace_id=w.id) AS entries,
      (SELECT COUNT(*) FROM tasks WHERE workspace_id=w.id) AS tasks,
      (SELECT SUM(h.amount) FROM task_holds h JOIN tasks t ON t.id=h.task_id
        JOIN credit_batches b ON b.id=h.batch_id JOIN credit_ledger l ON l.source_id=t.id
        WHERE t.workspace_id=w.id AND b.workspace_id=w.id AND l.workspace_id=w.id AND t.status='pending'
          AND t.cost=4 AND l.type='reserve' AND l.amount=-4) AS held
      FROM workspaces w WHERE w.owner_user_id IN (${ids})`)
    assert.deepEqual(wallets.map(w => w.owner_user_id).sort(), clients.map(c => c.id).sort())
    for (const w of wallets) assert.deepEqual([w.remaining, w.net, w.entries, w.tasks, w.held].map(Number), [36, 36, 2, 1, 4])
  })

  if (db.kind === 'd1') await t.test('建单与审批在批次提交前遇到停卖、变价，拒绝旧报价', async () => {
    const client = await register()
    const plan = { planId: 'spark' }
    const change = (query: SQL) => access(db, async repo => {
      repo.writes.push({ query, expected: 1 })
    }, { global: true })
    if (enabled('agents')) {
      const { token } = await client.ok('agent.create', { name: '下单', scopes: ['billing.checkout'] })
      const response = await api(new Request(origin + '/api/actions/billing.checkout', {
        method: 'POST', body: JSON.stringify(plan),
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
      }))
      assert.equal(response.status, 200)
      const { approvalId } = await response.json()
      beforeBatch = () => change(sql`UPDATE plans SET price=price+1 WHERE id='spark'`)
      const decision = await admin.send('approval.decide', { id: approvalId, approve: true })
      assert.equal(decision.status, 409)
      assert.match((await decision.json()).error, /报价已变更/)
      assert.equal((await rows(sql`SELECT status FROM approvals WHERE id=${approvalId}`))[0].status, 'pending')
    }
    beforeBatch = () => change(sql`UPDATE plans SET enabled=0 WHERE id='spark'`)
    assert.equal((await client.send('billing.checkout', plan)).status, 404)
    assert.deepEqual(await rows(sql`SELECT id FROM orders WHERE user_id=${client.id}`), [])
  })
}

test('SQLite 高并发一致性', { skip }, async t => {
  const db = await sqliteStore(':memory:')
  t.after(() => db.close())
  await stress(t, db)
})
test('本地 D1 高并发一致性', { skip }, async t => {
  const { getPlatformProxy } = await import('wrangler')
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false, remoteBindings: false, envFiles: [] })
  t.after(() => proxy.dispose())
  // 每次 openD1 都构造独立的 atomic 函数，避免实例间共用进程内队列。
  const stores = []
  for (let i = 0; i < 8; i++) stores.push(await openD1(proxy.env.DB, 'sandbox'))
  assert.equal(new Set(stores.map(s => s.atomic)).size, 8)
  await stress(t, stores[0], stores.map(s => createApi(s, { TENON_SANDBOX: 'true' })))
})
const connectionString = process.env.TEST_POSTGRES_URL
test('PostgreSQL 高并发一致性', { skip: skip || (!connectionString && '未设置 TEST_POSTGRES_URL') }, async t => {
  const schema = 'tenon_stress_' + crypto.randomUUID().replaceAll('-', '')
  const pool = new Pool({ connectionString, options: '-c search_path=' + schema })
  t.after(() => pool.end())
  await pool.query('CREATE SCHEMA ' + schema)
  try {
    assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name, schema)
    await stress(t, await openPostgres(pool, 'sandbox'))
  } finally {
    await pool.query('DROP SCHEMA ' + schema + ' CASCADE')
  }
})

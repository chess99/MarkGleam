import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from 'drizzle-orm'
import type { D1Database } from '@cloudflare/workers-types'
import { createApi } from './api.ts'
import { openD1 } from './db/runtime.ts'
import { fixture, origin, other, person } from './fixtures.ts'
import { enabled } from '../product.ts'

test('试用按账户领取，撤销不追回已用或已预占积分，不扰动后来的付费订阅', { skip: !enabled('billing') }, async t => {
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  const admin = await register(), user = await register(other), outsider = await register({ ...person, email: 'third@example.org' })
  const call = (owner: typeof user | null, name: string, input: object = {}, headers = {}) =>
    execute('actions/' + name, input, { ...owner?.headers, ...headers })
  const ok = async (owner: typeof user, name: string, input: object = {}) => {
    const r = await call(owner, name, input); assert.equal(r.status, 200, name + ': ' + await r.clone().text()); return r.json()
  }
  const userId = user.user.id
  const issue = { userId, planId: 'studio-month', memberDays: 3 }
  assert.equal((await call(null, 'trial.invite', issue)).status, 401)
  assert.equal((await call(user, 'trial.invite', issue)).status, 403)
  const { trialId: id } = await ok(admin, 'trial.invite', issue)
  assert.equal((await call(outsider, 'trial.accept', { id })).status, 404)
  assert.equal((await call(user, 'my.rights', { userId: outsider.user.id })).status, 400)
  assert.equal((await call(outsider, 'billing.rights', { userId })).status, 403)
  assert.equal((await ok(outsider, 'my.rights')).items.some((v: { id: string }) => v.id === id), false)
  assert.equal((await call(admin, 'trial.invite', issue)).status, 409)
  if (enabled('agents')) {
    const { token } = await ok(user, 'agent.create', { name: 'tests', scopes: ['trial.accept', 'my.rights'], expiresInDays: 1 })
    assert.equal((await call(null, 'trial.accept', { id }, { authorization: 'Bearer ' + token })).status, 403)
  }
  await ok(user, 'trial.accept', { id })
  const rights = await ok(user, 'my.rights')
  assert.deepEqual(rights.items.filter((v: {id: string}) => v.id === id).map((v: {kind: string}) => v.kind).sort(), ['invite','trial'])
  assert(!JSON.stringify(rights).includes(other.email))
  let spent = 0, held = 0, pending
  if (enabled('ai')) {
    const job = await ok(user, 'ai.create', { kind: 'image', prompt: '样本', style: 'poster' })
    await ok(user, 'ai.finish', { taskId: job.taskId, success: true })
    pending = await ok(user, 'ai.create', { kind: 'image', prompt: '样本', style: 'poster' })
    spent = held = 4
  }
  const order = await ok(user, 'billing.checkout', { planId: 'studio-year' })
  await ok(user, 'billing.pay', { orderId: order.orderId })
  const state = async () => (await (await execute('state', undefined, user.headers)).json()).data
  const before = await state()
  assert.equal((await call(admin, 'trial.revoke', { userId: outsider.user.id, id })).status, 404)
  const result = await ok(admin, 'trial.revoke', { userId, id })
  assert.equal(result.recovered, 300 - spent - held)
  assert.equal((await call(admin, 'trial.revoke', { userId, id })).status, 409)
  if (enabled('ai') && pending) await ok(user, 'ai.finish', { taskId: pending.taskId, success: false })
  const after = await state()
  assert.equal(after.balance, before.balance - result.recovered)
  assert.deepEqual(after.subscription, before.subscription)
  assert.deepEqual(after.orders, before.orders)
  assert.equal(after.membership, null)
  assert.equal((await call(admin, 'trial.invite', issue)).status, 409)
  const audit = await db.unit(tx => tx.rows(sql`SELECT operation FROM audit_logs WHERE operation LIKE ${'trial.%.' + id}`))
  assert.deepEqual(audit.map(a => a.operation).sort(), ['trial.accept.', 'trial.invite.', 'trial.revoke.'].map(a => a + id).sort())
})

test('兑换批次预览只返回安全额度、上限不按去重账户折减', { skip: !enabled('billing') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const admin = await register(), args = { amount: 20, count: 10, limit: 50, days: 1 }
  const call = (x: object, preview = false) => execute('actions/redeem.create', x, { ...admin.headers, ...(preview && { 'x-preview': 'true' }) })
  const preview = await (await call(args, true)).json()
  assert.deepEqual(preview.result, {})
  assert.deepEqual(preview.quote.gross, { claims: 500, credits: 10000, memberDays: 0, cap: 1000000, daysCap: 36500 })
  assert.equal((await call({ ...args, amount: 2001 })).status, 400)
  assert.equal((await call({ ...args, expectedCredits: 21 })).status, 409)
  assert.equal((await call({ planId: 'studio-month', memberDays: 367, count: 100, limit: 1, days: 5 })).status, 400)
  const rows = await db.unit(tx => tx.rows(sql`SELECT count(*) AS n FROM redeem_codes`))
  assert.equal(rows[0].n, 0)
})

test('邀请不预先发放权益，过期或领前开通会员均不能激活，撤销待领取邀请不影响钱包', { skip: !enabled('billing') }, async t => {
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  const admin = await register(), client = await register(other), userId = client.user.id
  const post = (ctx: typeof admin, n: string, args: object) => execute('actions/' + n, args, ctx.headers)
  const invite = async () => {
    const r = await post(admin, 'trial.invite', { userId, planId: 'studio-month', memberDays: 1 })
    assert.equal(r.status, 200); return (await r.json()).trialId
  }
  const first = await invite()
  await db.unit(tx => tx.apply([{query: sql`UPDATE trial_invitations SET invite_until=1 WHERE id=${first}`, expected: 1}]))
  assert.equal((await post(client, 'trial.accept', {id: first})).status, 409)
  const id = await invite()
  const checkout = await post(client, 'billing.checkout', { planId: 'studio-month' })
  await post(client, 'billing.pay', {orderId: (await checkout.json()).orderId})
  assert.equal((await post(client, 'trial.accept', {id})).status, 409)
  assert.deepEqual(await (await post(admin, 'trial.revoke', {id, userId})).json(), { trialId: id, recovered: 0 })
  assert.equal((await db.unit(tx => tx.rows(sql`SELECT id FROM credit_batches WHERE id=${id}`))).length, 0)
})

test('本地 D1 权益分页：八种来源、稳定顺序、空页计数、账户隔离', { skip: !enabled('billing') }, async t => {
  const { getPlatformProxy } = await import('wrangler')
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false, remoteBindings: false, envFiles: [] })
  t.after(() => proxy.dispose())
  const handle = createApi(await openD1(proxy.env.DB, 'sandbox'), { TENON_SANDBOX: 'true' })
  const call = (path: string, args: object, cookie = '') => handle(new Request(origin + '/api/' + path, {
    method: 'POST', headers: { origin, cookie, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify(args),
  }))
  async function register(email: string) {
    const r = await call('auth/register', { ...person, email })
    assert.equal(r.status, 200)
    return { id: (await r.json()).user.id as string, cookie: r.headers.get('set-cookie')!.split(';')[0] }
  }
  type Account = Awaited<ReturnType<typeof register>>
  const admin = await register(person.email), target = await register(other.email), outsider = await register('other@example.org')
  const send = (a: Account, n: string, args: object = {}) => call('actions/' + n, args, a.cookie)
  const ok = async (a: Account, n: string, args: object = {}) => {
    const r = await send(a, n, args)
    assert.equal(r.status, 200, n + ': ' + await r.clone().text())
    return r.json()
  }
  const userId = target.id
  const { trialId: id } = await ok(admin, 'trial.invite', { userId, planId: 'studio-month', memberDays: 5 })
  await ok(target, 'trial.accept', { id })
  await ok(admin, 'trial.revoke', { userId, id })
  // 强制同一试用的三条事件并列，验证 kind 是非偶然的末级排序。
  await proxy.env.DB.prepare("UPDATE trial_invitations SET accepted_at=created_at, revoked_at=created_at WHERE id=?").bind(id).run()
  for (const planId of ['spark', 'studio-year']) {
    const { orderId } = await ok(target, 'billing.checkout', { planId })
    await ok(target, 'billing.pay', { orderId })
    if (planId === 'studio-year') await ok(admin, 'billing.refund', { orderId })
  }
  await ok(admin, 'billing.gift', { userId, planId: 'studio-month', memberDays: 2 })
  await ok(admin, 'credits.grant', { userId, amount: 7, reason: 'literal %_ test', days: 1 })
  await ok(admin, 'credits.grant', { userId: outsider.id, amount: 99, reason: 'outsider-only-test' })
  await proxy.env.DB.prepare(`UPDATE credit_batches SET expires_at=1 WHERE user_id=? AND id=(
    SELECT source_id FROM credit_ledger WHERE user_id=? AND reason='literal %_ test')`).bind(userId, userId).run()

  const all = await ok(target, 'my.rights', { limit: 100 })
  const kinds = new Set(all.items.map((x: { kind: string }) => x.kind))
  assert.deepEqual(kinds, new Set(['grant','revoke','paid','refund','refunded','gift','invite','trial','revoked','expire']))
  assert.equal(all.total, all.items.length)
  assert.deepEqual(all.items.filter((x: { id: string }) => x.id === id).map((x: { kind: string }) => x.kind), ['invite','revoked','trial'])
  assert(all.items.filter((x: { id: string }) => x.id === id).every((x: { memberDays: number }) => x.memberDays === 5))
  for (const mine of [true, false]) {
    const page = (args: { limit: number; offset?: number; query?: string }) =>
      mine ? ok(target, 'my.rights', args) : ok(admin, 'billing.rights', { userId, ...args })
    const collected = []
    for (let offset = 0; offset < all.total; offset += 3) {
      const batch = await page({ limit: 3, offset })
      assert.equal(batch.total, all.total)
      collected.push(...batch.items)
    }
    assert.deepEqual(collected, all.items)
    assert.deepEqual(await page({ limit: 3, offset: all.total + 5 }), { total: all.total, items: [] })
    assert.deepEqual(await page({ limit: 3, offset: 100, query: '%_' }), { total: 1, items: [] })
    assert.deepEqual((await page({ limit: 3, query: '%_' })).items.map((x: { label: string }) => x.label), ['literal %_ test'])
    assert.deepEqual(await page({ limit: 3, query: 'outsider-only-test' }), { total: 0, items: [] })
  }
  assert.equal((await send(outsider, 'my.rights', { userId })).status, 400)
  assert.equal((await send(outsider, 'billing.rights', { userId })).status, 403)
})

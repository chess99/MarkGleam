import assert from 'node:assert/strict'
import { createApi, isolated, type Settings } from './api.ts'
import { sqliteStore } from './local.ts'
import { sql } from 'drizzle-orm'
import { modules } from '../contracts/modules.ts'
import type { Feature } from '../product.ts'
import { reconcileModules, read as select } from './db/select.ts'
import type { RelationalDb } from './storage.ts'
import { available } from './features.ts'

export const read = (db: RelationalDb) => select(db, async q => {
  await q.roles(sql`1=1`)
  q.s.approvals = await q.repo.list('approvals', sql`ORDER BY created_at DESC`) // @only agents
  q.s.deliveries = await q.repo.list('outboxDeliveries', sql``)
  q.s.audit = await q.repo.list('auditLogs', sql``)
  q.s.domain.orders = await q.repo.list('orders', sql``) // @only billing
  q.s.domain.posts = await q.repo.list('posts', sql``) // @only content
})

export const origin = 'https://localhost'
export const identityTestConfig = { BETTER_AUTH_SECRET: crypto.randomUUID()+crypto.randomUUID(), BETTER_AUTH_URL: origin }
export const person = { email: 'owner@example.org', name: '橙子', password: 'Unique-Password-For-Tests' }
export const other = { ...person, email: 'user@example.org' }
export async function fixture(env: Settings = { TENON_SANDBOX: 'true' }) {
  const db = await sqliteStore(':memory:', env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production')
  return fixtureDb(db,env)
}
export function fixtureDb<T extends RelationalDb>(db:T, env:Settings) {
  const handle = createApi(db, { ...identityTestConfig, ...env })
  const execute = (path: string, data?: object, headers: Record<string, string> = {}) =>
    handle(new Request(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { origin, ...(path === 'mcp' && {accept:'application/json, text/event-stream'}), 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), ...headers },
      body: data && JSON.stringify(data),
    }))
  const register = async (data: typeof person & { ref?: string } = person) => {
    const result = await execute('auth/register', data)
    assert.equal(result.status, 200)
    const cookie = result.headers.getSetCookie().find(v=>v.startsWith('__Secure-better-auth.session_token='))!
    assert.match(cookie, /HttpOnly/i); assert.match(cookie, /SameSite=Lax/i); assert.match(cookie, /; Secure/i)
    return { headers: { cookie: cookie.split(';')[0] }, ...await result.json() }
  }
  return { db, execute, register, store: isolated(db, env) }
}

export async function checkDisabled(feature: Feature, action: string) {
  const { db, register, execute } = await fixture()
  try {
    const { headers } = await register()
    assert.equal((await execute('actions/' + action, {}, headers)).status, 403)
    const response = await execute('operations', undefined, headers)
    assert.equal(response.status, 200)
    const names = (await response.json()).map((op: { name: string }) => op.name)
    assert.ok(names.includes('workspace.read'))
    const spec = modules[feature]
    for (const name of spec.operations) assert.ok(!names.includes(name), name)
    await reconcileModules(db)
    for (const table of spec.tables) {
      const rows = await db.unit(tx => tx.rows(sql`SELECT * FROM ${sql.identifier(table)} LIMIT 1`))
      assert.deepEqual(rows, [], table)
    }
  } finally { await db.close() }
}

export const restrictedLists = ['submission.list', 'affiliate.withdrawals', 'redeem.list', 'approval.list',
  'audit.list', 'delivery.list', 'agent.list', 'admin.accounts', 'admin.activity', 'admin.roles', 'billing.plans'].filter(available)

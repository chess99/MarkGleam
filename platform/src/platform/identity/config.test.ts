import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { backup, verify, restore } from '../backup.ts'
import { openSQLite } from '../db/runtime.node.ts'
import { workersPassword } from '../password-codec.ts'
import { identityService } from './config.ts'

test('Better Auth authenticates using the application password codec and its persistent Drizzle session', async () => {
  const connection = new DatabaseSync(':memory:')
  try {
    const db = await openSQLite(connection, 'sandbox')
    const origin = 'http://localhost:4300'
    const provisioned: string[] = []
    const config = { origin, secret: crypto.randomUUID() + crypto.randomUUID(), dialect: 'sqlite' as const,
      database: db.orm, beforeUser: async () => {}, beforeSession: async (id: string) => { provisioned.push(id) } }
    const auth = identityService(config)
    const call = (name: string, body: object | null, cookie?: string) => auth.handler(new Request(origin + '/api/identity/' + name, {
      method: body ? 'POST' : 'GET', headers: { origin, 'content-type': 'application/json',
        'user-agent': 'test synthetic', ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }),
    }))
    const sign = await call('sign-up/email', { name: 'Test', email: 'sample@example.test', password: 'local test password 123' })
    assert.equal(sign.status, 200, await sign.clone().text())
    const result = await sign.json() as { user: { id: string } }
    assert.ok(result.user.id)
    const row = connection.prepare('SELECT password FROM identity_accounts').get()
    assert.match(String(row?.password), /^v1\$/)
    assert.ok(await workersPassword.verify({ hash: String(row?.password), password: 'local test password 123' }))
    assert.deepEqual(provisioned, [result.user.id])
    const cookies = sign.headers.getSetCookie().map(h => h.split(';')[0]).join('; ')
    const afterRestart = identityService(config)
    const state = (await (await afterRestart.handler(new Request(origin + '/api/identity/get-session', { headers: { cookie: cookies } }))).json()) as { user: { id: string } }
    assert.equal(state.user.id, result.user.id)
    const session = connection.prepare('SELECT ip_address,user_agent FROM identity_sessions').get()
    assert.equal(session?.ip_address, null); assert.equal(session.user_agent, null)
    assert.equal((await call('sign-in/email', { email: 'sample@example.test', password: 'not the same password' })).status, 401)
    const login = await call('sign-in/email', { email: 'sample@example.test', password: 'local test password 123' })
    assert.equal(login.status, 200, await login.clone().text())
    assert.deepEqual(provisioned, [result.user.id, result.user.id])
    const archive = verify(await backup(db, 'local-only-test-backup-2026'), 'local-only-test-backup-2026')
    assert.equal(archive.tables.identity_users.length, 1)
    assert.equal(archive.tables.identity_accounts.length, 1)
    assert.deepEqual(archive.tables.identity_sessions, [])
    assert.deepEqual(archive.tables.identity_verifications, [])
    const copy = new DatabaseSync(':memory:')
    try {
      const destination = await openSQLite(copy, 'sandbox')
      await restore(destination, archive, true)
      const restored = identityService({ ...config, database: destination.orm })
      assert.equal(await (await restored.handler(new Request(origin + '/api/identity/get-session', { headers: { cookie: cookies } }))).json(), null)
      const relogin = await restored.handler(new Request(origin + '/api/identity/sign-in/email', {
        method: 'POST', headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'sample@example.test', password: 'local test password 123' }),
      }))
      assert.equal(relogin.status, 200, await relogin.clone().text())
      assert.equal((await relogin.json() as { user: { id: string } }).user.id, result.user.id)
    } finally { copy.close() }
    await call('sign-out', {}, cookies)
    assert.equal(await (await call('get-session', null, cookies)).json(), null)
  } finally { connection.close() }
})

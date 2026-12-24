import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { D1Database } from '@cloudflare/workers-types'
import { Pool } from 'pg'
import { fixtureDb, origin as fixtureOrigin, other } from '../fixtures.ts'
import type { RelationalDb } from '../storage.ts'
import { openD1 } from '../db/runtime.ts'
import { openPostgres } from '../db/runtime.node.ts'
import { backup, restore, verify } from '../backup.ts'
import { identityService, type IdentityConfig } from './config.ts'

const origin = 'https://auth-test.invalid'
function config(database: IdentityConfig['database'], dialect: IdentityConfig['dialect']): IdentityConfig {
  return { database, dialect, origin, secret: crypto.randomUUID() + crypto.randomUUID(),
    beforeUser: async () => {}, beforeSession: async () => {} }
}
type Auth = ReturnType<typeof identityService>
const call = (a: Auth, path: string, body?: object, cookie = '') => a.handler(new Request(origin + '/api/identity/' + path, {
  method: body ? 'POST' : 'GET', headers: { origin, 'content-type': 'application/json', cookie },
  ...(body && { body: JSON.stringify(body) }),
}))
const password = 'synthetic-local-account-password'
async function roundtrip(opts: IdentityConfig) {
  const service = identityService(opts), email = crypto.randomUUID() + '@example.test'
  const reg = await call(service, 'sign-up/email', { name: 'Test', email, password })
  assert.equal(reg.status, 200, await reg.clone().text())
  const { user } = await reg.json() as { user: { id: string } }
  const cookie = reg.headers.getSetCookie().map(s => s.split(';')[0]).join('; ')
  const reopened = await (await call(identityService(opts), 'get-session', undefined, cookie)).json() as { user: { id: string } }
  assert.equal(reopened.user.id, user.id)
  return { user, cookie, email }
}

async function contendInvites(db:RelationalDb){
  const open=fixtureDb(db,{TENON_SANDBOX:'true'}), owner=await open.register()
  const token=new URL(owner.previewUrl,fixtureOrigin).searchParams.get('token')
  assert.equal((await open.execute('auth/verify',{token},owner.headers)).status,200)
  const issue=await open.execute('auth/admin/invitations',{days:2,maxUses:2},owner.headers)
  assert.equal(issue.status,200,await issue.clone().text())
  const { invite,id }=await issue.json()
  const spare=await open.execute('auth/admin/invitations',{days:2},owner.headers)
  assert.equal(spare.status,200,await spare.clone().text())
  const next=(await spare.json()).invite
  const {execute}=fixtureDb(db,{TENON_SANDBOX:'true',TENON_REGISTRATION:'invite'})
  const results=await Promise.all([1,2,3,4].map(n=>execute('auth/register',
    {...other,email:'dialect'+n+'@example.test',invite})))
  assert.deepEqual(results.map(r=>r.status).sort(),[200,200,403,403])
  const refused=results.findIndex(r=>r.status===403)+1
  assert.equal((await execute('auth/register',{...other,email:'dialect'+refused+'@example.test',invite:next})).status,200)
  const list=await (await execute('admin/invitations',undefined,owner.headers)).json()
  assert.equal(list.items.find((row:{id:string})=>row.id===id).usedCount,2)
}

test('真实 D1 绑定上的 Better Auth 不依赖交互事务', async t => {
  const { getPlatformProxy } = await import('wrangler')
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false, remoteBindings: false, envFiles: [] })
  t.after(() => proxy.dispose())
  const db = await openD1(proxy.env.DB, 'sandbox')
  await roundtrip(config(db.orm, 'sqlite'))
  await contendInvites(db)
})

const url = process.env.TEST_AUTH_POSTGRES
test('PostgreSQL：身份、密码与备份恢复；旧 cookie 失效', { skip: !url && '未提供专用临时 PG' }, async () => {
  if (!url || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) throw new Error('仅本机测试库')
  const pg = new Pool({ connectionString: url })
  const namespace = 'identity_test_' + crypto.randomUUID().replaceAll('-', '')
  const second = namespace + '_copy'
  const a = new Pool({ connectionString: url, options: '-c search_path=' + namespace })
  const b = new Pool({ connectionString: url, options: '-c search_path=' + second })
  try {
    await pg.query('CREATE SCHEMA ' + namespace); await pg.query('CREATE SCHEMA ' + second)
    const db = await openPostgres(a, 'sandbox'), restored = await openPostgres(b, 'sandbox')
    const opts = config(db.orm, 'pg'), { cookie, user, email } = await roundtrip(opts)
    const archive = verify(await backup(db, 'local-only-test-backup-2026'), 'local-only-test-backup-2026')
    assert.equal(archive.tables.identity_accounts.length, 1)
    assert.deepEqual(archive.tables.identity_sessions, [])
    await restore(restored, archive, true)
    const auth = identityService({ ...opts, database: restored.orm })
    assert.equal(await (await call(auth, 'get-session', undefined, cookie)).json(), null)
    const signed = await call(auth, 'sign-in/email', { email, password })
    assert.equal(signed.status, 200, await signed.clone().text())
    assert.equal((await signed.json() as { user: { id: string } }).user.id, user.id)
    await contendInvites(db)
  } finally {
    await a.end(); await b.end()
    await pg.query('DROP SCHEMA IF EXISTS ' + namespace + ' CASCADE')
    await pg.query('DROP SCHEMA IF EXISTS ' + second + ' CASCADE')
    await pg.end()
  }
})

import { enabled } from '../product.ts'
import * as schema from './db/schema.sqlite.ts'
import { eq, getTableName, sql } from 'drizzle-orm'
import { blob, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { localStore, sqliteStore } from './local.ts'
import { write } from './db/select.ts'
import { connectLibsql, libsqlConfig, openTurso, tursoStore } from './turso.ts'
import { backup, restore, verify, snapshot } from './backup.ts'


async function seed(source: import('./db/runtime.ts').RelationalDb) {
  await write(source, async () => {}, s => {
    const session = { userId: 'u', digest: 'sensitive', expiresAt: Date.now() + 600000 }
    s.users.push({ id: 'u', email: 'private@example.org', name: '用户', verified: true, role: 'user', createdAt: 1 })
    s.codes.push({ ...session, purpose: 'reset' })
    if (enabled('agents')) s.agents.push({ ...session, id: 'a', name: 'key', createdAt: 1, scopes: ['workspace.read'] })
  })
}

test('Turso libSQL 真实文件：业务注册、原子回滚、自建表与备份跨驱动恢复', async t => {
  mkdirSync('.data', { recursive: true })
  const base = resolve('.data')
  const dir = process.env.TENON_TEST_LIBSQL_DIR || mkdtempSync(join(base, 'turso-'))
  assert.equal(resolve(dir, '..'), base)
  if (!process.env.TENON_TEST_LIBSQL_DIR) {
    // The native Windows engine can hold a mapped file until process exit.
    // Only the parent that created this temporary directory removes it.
    const env = { ...process.env, TENON_TEST_LIBSQL_DIR: dir }
    delete (env as NodeJS.ProcessEnv).NODE_TEST_CONTEXT
    const run = spawnSync(process.execPath, ['--import', 'tsx','--test','--test-name-pattern=Turso libSQL', 'src/platform/databases.test.ts'],
      { env, encoding:'utf8', windowsHide:true })
    t.after(() => rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100}))
    assert.equal(run.status,0,run.stdout + run.stderr)
    assert.match(run.stdout, /libsql fixture verified/, run.stdout + run.stderr)
    return
  }
  // libSQL uses a SQLite URI, not a URL inferred from caller environment.
  const url = 'file:' + join(dir, 'business.db').replaceAll('\\\\', '/')
  for (const value of ['libsql://secret@demo.invalid', 'https://demo.invalid?token=no', 'http://demo.invalid']) {
    assert.throws(() => libsqlConfig(value, 'not-a-token'))
  }
  assert.throws(() => libsqlConfig('libsql://demo.invalid'))
  assert.equal(libsqlConfig('libsql://demo.invalid', 'synthetic').url, 'https://demo.invalid')
  const db = await tursoStore(url, undefined, 'sandbox')
  try {
    const custom = sqliteTable('project_notes', { id: text('id').primaryKey(), title: text('title').notNull(),
      bytes: blob('bytes', { mode:'buffer' }), sequence: integer('sequence') })
    await db.orm.run(sql.raw('CREATE TABLE project_notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, bytes BLOB, sequence INTEGER)'))
    await db.orm.insert(custom).values({ id: 'one', title: 'before', bytes:Buffer.from([0,255,10]), sequence: 4294968300 })
    await db.orm.update(custom).set({title: 'after'}).where(eq(custom.id, 'one'))
    const [actual] = await db.orm.select().from(custom)
    assert.equal((await db.withSchema({ projectNotes:custom }).query.projectNotes.findFirst())?.id,'one')
    assert.throws(() => db.withSchema({ users:custom }), /重名/)
    assert.equal(actual.id,'one'); assert.equal(actual.title,'after')
    assert.equal(actual.sequence,4294968300); assert.deepEqual([...new Uint8Array(actual.bytes!)],[0,255,10])
    await assert.rejects(db.atomic([
      { query: sql`INSERT INTO project_notes (id,title) VALUES ('rolled-back','one')`, expected: 1 },
      { query: sql`DELETE FROM project_notes WHERE id='absent'`, expected: 1 },
    ]), /记录数量/)
    assert.equal((await db.orm.select().from(custom)).length, 1)
    const values = await Promise.all(Array.from({length:6}, () => db.count('test', 100)))
    assert.deepEqual(values,[1,2,3,4,5,6])
    await db.orm.delete(custom).where(eq(custom.id,'one'))
    await seed(db)
    const pass = crypto.randomUUID()
    const archive = verify(await backup(db, pass), pass)
    const mirrorUrl = url.replace(/business\.db$/, 'restore.db')
    const mirror = await tursoStore(mirrorUrl, undefined, 'sandbox')
    try {
      await restore(mirror,archive,true)
      assert.equal((await snapshot(mirror)).users[0].id,'u')
      await assert.rejects(restore(mirror,archive,true), /已有数据/)
    } finally { await mirror.close() }
    const dest = await sqliteStore(':memory:')
    try {
      await restore(dest,archive,true)
      assert.equal((await snapshot(dest)).users[0].id,'u')
    } finally { await dest.close() }
  } finally { await db.close() }
  // Simulate a delivered COMMIT whose acknowledgement is lost. The durable write occurs once.
  const client = await connectLibsql(url)
  try {
    const wrapped = await openTurso(client,'sandbox')
    let commits = 0
    const original = client.transaction.bind(client)
    client.transaction = async (mode?: import('@libsql/client/http').TransactionMode) => {
      const tx = await original(mode)
      const commit = tx.commit.bind(tx)
      tx.commit = async () => { await commit(); if (++commits === 1) throw Error('synthetic lost commit response') }
      return tx
    }
    await assert.rejects(wrapped.count('ambiguous',100), /lost commit response/)
    assert.equal(commits,1)
    assert.equal((await client.execute("SELECT hits FROM tenon_limits WHERE id='ambiguous'")).rows[0].hits,1)
  } finally { client.close() }
  await assert.rejects(tursoStore(url,undefined,'production'), /环境不匹配/)
  const reopened = await localStore({ DATABASE_URL:url, TENON_SANDBOX:'true' })
  try { assert.equal(reopened.kind,'turso'); assert.equal((await snapshot(reopened)).users.length,1) }
  finally { await reopened.close() }
  console.log('libsql fixture verified')
})

test('快照篡改和错误口令无法解密，跨环境、非空库及并发恢复受保护', async t => {
  const source = await sqliteStore(':memory:')
  const target = await sqliteStore(':memory:')
  t.after(async () => { await source.close?.(); await target.close?.() })
  const password = crypto.randomUUID()
  await assert.rejects(backup(source, password), /数据库为空/)
  await seed(source)
  const bytes = await backup(source, password)
  assert(!bytes.includes('private@example.org'))
  const damaged = Buffer.from(bytes)
  damaged[damaged.length - 1] ^= 1
  assert.throws(() => verify(damaged, password))
  assert.throws(() => verify(bytes, crypto.randomUUID()))
  const archive = verify(bytes, password)
  await assert.rejects(restore(target, archive, false))
  assert.equal((await snapshot(target)).users.length, 0)
  assert.equal(bytes.subarray(0, 8).toString(), 'TENONDB2')
  assert.deepEqual(Object.keys(archive.tables).sort(), Object.values(schema).map(getTableName).sort())
  const broken = structuredClone(archive)
  broken.tables.workspaces[0].version = -1
  await assert.rejects(restore(target, broken, true))
  delete broken.tables.workspaces[0].version
  if (enabled('agents')) broken.tables.agent_tokens[0].workspace_id = 'absent'
  else broken.tables.workspace_members[0].workspace_id = 'absent'
  await assert.rejects(restore(target, broken, true))
  delete archive.tables.workspaces[0].version
  delete archive.tables.schema_migrations
  if (enabled('agents')) delete archive.tables.agent_tokens[0].credential_version
  const history = (await snapshot(target)).schema_migrations
  const outcomes = await Promise.allSettled([restore(target, archive, true), restore(target, archive, true)])
  assert.equal(outcomes.filter(v => v.status === 'fulfilled').length, 1)
  await assert.rejects(restore(target, archive, true))
  const state = await snapshot(target)
  assert.deepEqual(state.schema_migrations, history)
  assert.equal(state.users[0].id, 'u')
  assert.equal(state.workspaces[0].version, 0)
  assert.deepEqual(state.identity_sessions, [])
  assert.deepEqual(state.verification_codes, [])
  if (enabled('agents')) assert(state.agent_tokens[0].revoked_at)
})

// @module billing
test('退款迁移之前的安装表与保留表备份均可恢复；有迁移记录的订单不能丢失请求凭据列', {
  skip: !enabled('billing'),
}, async t => {
  const source = await sqliteStore(':memory:')
  t.after(() => source.close())
  await seed(source)
  await write(source, async () => {}, s => { s.domain.orders.push({ userId: 'u', createdAt: 5, id: 'old',
    planId: 'spark', credits: 100, interval: 'once', status: 'paid', reference: 'stripe:pi_old', amount: 900 }) })
  const pw = crypto.randomUUID()
  const archive = verify(await backup(source, pw), pw)
  for (const retained of [false, true]) {
    const target = await sqliteStore(':memory:')
    t.after(() => target.close())
    const old = structuredClone(archive)
    const rows = old.tables.orders
    delete rows[0].stripe_refund_json
    if (retained) { delete old.tables.orders; old.retained = { orders: rows } }
    await assert.rejects(restore(target, old, true))
    old.tables.schema_migrations = old.tables.schema_migrations.filter(row => row.id !== '0005_stripe_refund')
    await restore(target, old, true)
    const [row] = (await snapshot(target)).orders
    assert.equal(row.stripe_refund_json, null)
    assert.equal(row.reference, 'stripe:pi_old')
    assert.equal(row.status, 'paid')
  }
})

test('campaign backup restores paused state and gates; older backup preserves unnamed codes', { skip: !enabled('billing') }, async t => {
  const source = await sqliteStore(':memory:')
  const target = await sqliteStore(':memory:')
  const older = await sqliteStore(':memory:')
  t.after(async () => { await source.close(); await target.close(); await older.close() })
  await seed(source)
  const now = Date.now()
  const legacy = { code: 'UNNAMED', amount: 3, limit: 4, expiresAt: now + 60_000, usedBy: ['u'] }
  await write(source, async () => {}, s => { s.domain.codes.push(legacy) })
  const password = crypto.randomUUID()
  const oldArchive = verify(await backup(source, password), password)
  const damagedTrial = structuredClone(oldArchive)
  delete damagedTrial.tables.trial_invitations
  await assert.rejects(restore(older, damagedTrial, true))
  delete oldArchive.tables.trial_invitations
  oldArchive.tables.schema_migrations = oldArchive.tables.schema_migrations.filter(row => row.id !== '0006_trial_invitations')
  const oldRows = oldArchive.tables.redeem_codes
  delete oldRows[0].campaign_id
  // Exercise legacy data found in the retained billing tables of a smaller deployment.
  delete oldArchive.tables.redeem_codes
  oldArchive.retained = { redeem_codes: oldRows }
  delete oldArchive.tables.redeem_campaigns
  delete oldArchive.tables.redeem_campaign_claims
  await restore(older, oldArchive, true)
  const oldState = await snapshot(older)
  assert.equal(oldState.redeem_codes[0].campaign_id, null)
  assert.equal(oldState.redeem_claims[0].code, legacy.code)
  assert.deepEqual(oldState.redeem_campaigns, [])
  await write(source, async () => {}, s => {
    s.domain.redeemCampaigns = [{ id: 'campaign', name: 'Synth', status: 'paused', policy: 'once', createdAt: now }]
    s.domain.codes.push({ ...legacy, code: 'NAMED', campaignId: 'campaign' })
    s.domain.redeemCampaignClaims = [{ campaignId: 'campaign', userId: 'u', code: 'NAMED' }]
    s.domain.batches.push({ id: 'named-grant', userId: 'u', createdAt: now, remaining: legacy.amount, spent: 0 })
    s.domain.redeemClaims = [{ code: 'NAMED', userId: 'u', claimedAt: now, rights: { grantId: 'named-grant' } }]
  })
  const archive = verify(await backup(source, password), password)
  const installed = verify(await backup(source, password, { scope: 'installed' }), password)
  assert.deepEqual(installed.tables.redeem_claims, archive.tables.redeem_claims)
  assert.equal(archive.tables.redeem_claims.find(row => row.code === legacy.code)?.rights_json, null)
  const named = archive.tables.redeem_claims.find(row => row.code === 'NAMED')!
  assert.equal(named.claimed_at, now)
  assert.deepEqual(JSON.parse(String(named.rights_json)), { grantId: 'named-grant' })
  const broken = structuredClone(archive)
  broken.tables.redeem_campaign_claims[0].code = legacy.code
  await assert.rejects(restore(target, broken, true))
  const badRights = structuredClone(installed)
  badRights.tables.credit_batches = badRights.tables.credit_batches.filter(row => row.id !== 'named-grant')
  await assert.rejects(restore(target, badRights, true))
  await restore(target, installed, true)
  const result = await snapshot(target)
  assert.deepEqual(result.redeem_claims.map(row=>({...row})), archive.tables.redeem_claims)
  assert.equal(result.redeem_campaigns[0].status, 'paused')
  assert.deepEqual(result.redeem_campaign_claims.map(row => ({ ...row })), archive.tables.redeem_campaign_claims)
  assert.equal(result.redeem_codes.find(row => row.code === 'NAMED')?.expires_at, legacy.expiresAt)
})
// @end

test('原生 Node 备份命令只创建新文件，离线校验不连接数据库', async t => {
  const dir = resolve('.data')
  mkdirSync(dir, { recursive: true })
  const root = mkdtempSync(join(dir, 'backup-test-'))
  t.after(() => {
    assert(resolve(root).startsWith(dir + sep + 'backup-test-'))
    rmSync(root, { recursive: true, force: true })
  })
  const filename = join(root, 'snapshot.tenon')
  const env = { ...process.env, DATABASE_URL: '', TENON_SANDBOX: 'true', TENON_BACKUP_PASSWORD: crypto.randomUUID(),
    TENON_DATA_DIR: join(root, 'source') }
  const source = await sqliteStore(env.TENON_DATA_DIR)
  await seed(source)
  await source.close?.()
  const cli = (command: string, file = filename, ...args: string[]) =>
    spawnSync(process.execPath, ['src/platform/backup.ts', command, file, ...args], {
      encoding: 'utf8', env, windowsHide: true,
    })
  for (const scope of ['all', 'installed']) {
    const file = join(root, scope + '.tenon')
    const result = cli('backup', file, '--scope', scope)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).scope, scope)
    assert.equal(verify(readFileSync(file), env.TENON_BACKUP_PASSWORD).scope, scope)
  }
  assert.equal(cli('backup').status, 0)
  const original = readFileSync(filename)
  assert.equal(cli('backup').status, 1)
  assert(readFileSync(filename).equals(original))
  env.DATABASE_URL = 'invalid:'
  assert.equal(cli('verify').status, 0)
  env.DATABASE_URL = ''
  env.TENON_DATA_DIR = join(root, 'target')
  assert.equal(cli('restore').status, 0)
  assert.equal(cli('restore').status, 1)
})

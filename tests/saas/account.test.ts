import { test, type TestContext } from 'node:test'
import { sql } from 'drizzle-orm'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createApi } from '../../saas/src/platform/api.ts'
import { sqliteStore } from '../../saas/src/platform/local.ts'
import { sha } from '../../saas/src/platform/model.ts'
import { authReturn, appReturn } from '../../saas/src/auth-return.ts'
import { d1Schema, d1Upgrade } from '../../saas/src/platform/db/bootstrap.ts'
import { readFile, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import product from '../../saas/src/product.json' with { type: 'json' }
import tools from '../../src/data/toolPages.json' with { type: 'json' }

test('工具页的登录目标逐一保留三语路径和尾斜线，过滤敏感查询', () => {
  for (const page of tools) {
    for (const [lang, path] of [
      ['zh', page.path],
      ['en', page.enPath],
      ['ja', page.enPath.replace('/en/', '/ja/')],
    ]) {
      assert.equal(appReturn(authReturn(path + '?token=discard#content'), lang), path)
    }
  }
  assert.equal(appReturn('/pricing', 'ja'), '/ja/pricing/')
  assert.equal(appReturn('/settings', 'zh'), undefined)
  assert.equal(appReturn('//elsewhere.invalid', 'en'), undefined)
  assert.equal(appReturn('/api/auth/logout', 'zh'), undefined)
})

test('按顺序应用 D1 迁移后与当前空库的登记、表、列、索引和触发器一致', async () => {
  const root = new URL('../../saas/migrations/', import.meta.url)
  const migrations = (await readdir(root)).filter((name) => name.endsWith('.sql')).sort()
  const deployed = new DatabaseSync(':memory:')
  const fresh = new DatabaseSync(':memory:')
  const describe = (db: DatabaseSync) => ({
    metadata: db.prepare('SELECT env_mode, schema_version FROM tenon_meta').all(),
    versions: db.prepare("SELECT id FROM schema_migrations WHERE id <> 'billing.v1' ORDER BY id").all(),
    objects: db
      .prepare(
        `SELECT type,name,tbl_name,CASE WHEN type <> 'table' THEN sql END AS definition
      FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name`,
      )
      .all(),
    columns: db
      .prepare(
        `SELECT m.name AS table_name,p.name,p.type,p."notnull",p.dflt_value,p.pk
      FROM sqlite_schema m,pragma_table_info(m.name) p
      WHERE m.type='table' AND m.name NOT LIKE 'sqlite_%' ORDER BY m.name,p.name`,
      )
      .all(),
  })
  try {
    for (const name of migrations) {
      const sql = await readFile(new URL(name, root), 'utf8')
      // 本机 SQLite 允许读所有表的索引，远程 D1 禁止对内部表执行 pragma_index_list。
      assert.doesNotMatch(sql, /FROM\s+sqlite_schema\s+(?:AS\s+)?\w+\s+JOIN\s+pragma_index_list\b/i)
      deployed.exec(sql)
      if (name === '0001_markgleam.sql') {
        deployed.exec(`INSERT INTO users(id,email,name,verified,created_at) VALUES('u','user@example.invalid','Member',1,1);
          INSERT INTO workspaces(id,name,kind,owner_user_id,created_at) VALUES('w','Personal','personal','u',1);
          INSERT INTO plans(id,name,price,credits,interval,enabled,sort_order) VALUES('pro','PRO',100,0,'once',1,0);
          INSERT INTO memberships VALUES ('g','w','u','pro','PRO',0,500,100,'gift',100),
            ('c','w','u','pro','PRO',0,500,500,'code',200)`)
      }
      if (name === '0003_lifetime_gifts.sql') {
        assert.equal(sql, d1Upgrade('production', 'billing', 2))
        assert.throws(() => deployed.exec(sql), /CHECK constraint/)
        assert.deepEqual(
          deployed.prepare('SELECT id,starts_at,expires_at FROM memberships ORDER BY id').all().map(row => ({ ...row })),
          [{ id: 'c', starts_at: 500, expires_at: 500 }, { id: 'g', starts_at: 100, expires_at: 500 }],
        )
        assert.deepEqual(deployed.prepare('PRAGMA foreign_key_check').all(), [])
        assert.ok(deployed.prepare("SELECT 1 FROM schema_migrations WHERE id='billing.v1'").get())
      }
    }
    fresh.exec(d1Schema('production'))
    assert.deepEqual(describe(deployed), describe(fresh))
    assert.equal(
      deployed.prepare("SELECT 1 FROM sqlite_schema WHERE name='image_profiles'").get(),
      undefined,
    )
  } finally {
    deployed.close()
    fresh.close()
  }
})

async function sandboxAccounts(t: TestContext) {
  const db = await sqliteStore(':memory:', 'sandbox', 'migrate')
  t.after(() => db.close())
  const origin = 'http://127.0.0.1:9876'
  const api = createApi(db, {
    TENON_SANDBOX: 'true',
    BETTER_AUTH_SECRET: randomUUID() + randomUUID(),
  })
  const client = () => {
    let cookie = ''
    return async (path: string, body?: object, expected = 200) => {
      const reply = await api(
        new Request(origin + '/api/' + path, {
          method: body ? 'POST' : 'GET',
          body: body && JSON.stringify(body),
          headers: {
            origin,
            cookie,
            'content-type': 'application/json',
            'idempotency-key': randomUUID(),
          },
        }),
      )
      const session = reply.headers
        .getSetCookie()
        .find((value) => value.includes('better-auth.session_token='))
      if (session) cookie = session.split(';')[0]
      assert.equal(reply.status, expected, path)
      return reply.json()
    }
  }
  const owner = client(),
    user = client()
  const member = { name: 'Member', email: 'member@example.invalid', password: randomUUID() }
  const admin = { ...member, email: 'owner@example.invalid' }
  await owner('auth/register', admin)
  return { db, api, origin, owner, user, member, admin }
}

test('只有管理员能签发和使用访问令牌，普通账户的旧令牌和待审批请求失效', async (t) => {
  const { db, api, origin, owner, user, member } = await sandboxAccounts(t)
  const { id } = (await user('auth/register', member)).user
  const input = { name: 'Orders', scopes: ['my.orders'] }
  await user('actions/agent.create', input, 403)
  await user('actions/my.agents', {}, 403)
  assert.ok(!(await user('operations')).some((op: { name: string }) => op.name === 'my.agents'))

  const operations = (token: string) => api(new Request(origin + '/api/operations', {
    headers: { authorization: 'Bearer ' + token },
  }))
  const key = await owner('actions/agent.create', input)
  assert.equal((await owner('actions/my.agents', {})).items[0].id, key.id)
  assert.equal((await operations(key.token)).status, 200)
  await user('actions/agent.revoke', { id: key.id }, 403)
  await owner('actions/agent.revoke', { id: key.id })
  assert.equal((await operations(key.token)).status, 401)

  // 模拟升级前已签发、尚未过期的个人令牌和已提交的请求。
  const legacy = randomUUID(), agentId = randomUUID(), approvalId = randomUUID()
  const now = Date.now()
  await db.atomic([
    { expected: 1, query: sql`INSERT INTO agent_tokens
      (id,workspace_id,user_id,name,digest,scopes_json,created_at,expires_at)
      SELECT ${agentId},id,${id},'Legacy',${await sha(legacy)},'["my.orders","billing.checkout"]',${now},${now + 60000}
      FROM workspaces WHERE owner_user_id=${id} AND kind='personal'` },
    { expected: 1, query: sql`INSERT INTO approvals
      (id,workspace_id,user_id,agent_id,operation,input_json,status,created_at)
      SELECT ${approvalId},workspace_id,user_id,id,'billing.checkout',${JSON.stringify({ planId: product.lifetime.id })},'pending',${now}
      FROM agent_tokens WHERE id=${agentId}` },
  ])
  assert.equal((await operations(legacy)).status, 401)
  assert.equal((await user('session?page=/zh/settings/api-keys')).agents, undefined)
  await owner('actions/approval.decide', { id: approvalId, approve: true }, 403)
})

test('买断会员可以直接永久赠送，保留限时记录且不产生订单、佣金和积分', async (t) => {
  const { owner, user, member, db } = await sandboxAccounts(t)
  const { id: userId } = (await user('auth/register', member)).user
  const planId = product.lifetime.id
  const gift = { userId, planId, lifetime: true }
  await user('actions/billing.gift', gift, 403)
  await owner('actions/billing.gift', { userId, planId }, 400)
  await owner('actions/billing.gift', { ...gift, memberDays: 30 }, 400)
  const limited = await owner('actions/billing.gift', { userId, planId, memberDays: 30 })
  assert.equal((await user('access')).entitlement, 'member')
  const { code } = await owner('actions/redeem.create', { planId, memberDays: 7, days: 3, limit: 1 })
  await user('actions/credits.redeem', { code })
  const grant = await owner('actions/billing.gift', gift)
  assert.equal(grant.expiresAt, null)
  await owner('actions/redeem.revoke', { userId, code })
  await owner('actions/billing.gift', gift, 409)
  await owner('actions/billing.gift', { userId, planId, memberDays: 1 }, 409)
  await owner('actions/trial.invite', { userId, planId, memberDays: 7 }, 409)
  await user('actions/billing.checkout', { planId }, 409)
  const snapshot = await user('access')
  assert.equal(snapshot.entitlement, 'lifetime')
  assert.equal(snapshot.order, null)
  assert.equal(snapshot.membership.source, 'gift')
  assert.equal(snapshot.membership.expiresAt, null)
  assert.equal((await user('state')).data.entitlement, 'lifetime')
  assert.equal((await owner('actions/admin.accounts', { userId })).items[0].accessLevel, 'lifetime')
  assert.equal((await owner('access')).entitlement, 'free')
  const [counts] = await db.read(rows => rows(sql`SELECT (SELECT count(*) FROM orders) AS orders,
    (SELECT count(*) FROM credit_batches) AS batches,
    (SELECT count(*) FROM memberships WHERE expires_at IS NULL) AS gifts,
    (SELECT expires_at FROM memberships WHERE id=${limited.id}) AS prior`))
  assert.deepEqual({ ...counts }, { orders: 0, batches: 0, gifts: 1, prior: limited.expiresAt })
})

test('兑换、撤销、删除身份、旧会话与重新注册均由账户服务裁决', async (t) => {
  const { owner, user, member, admin } = await sandboxAccounts(t)
  await owner('auth/delete', { email: admin.email }, 409)
  const account = (await user('auth/register', member)).user
  const params = { planId: product.lifetime.id, memberDays: 7, days: 3, limit: 1 }
  await user('actions/redeem.create', params, 403)
  const issued = await owner('actions/redeem.create', params)
  const code = issued.code
  await user('actions/credits.redeem', { code })
  const snapshot = await user('access')
  assert.equal(snapshot.entitlement, 'member')
  assert.equal(snapshot.membership.source, 'code')
  assert.equal(snapshot.order, null)
  assert.equal(snapshot.plan.credits, 0)
  await user('actions/credits.redeem', { code }, 409)
  await owner('actions/redeem.revoke', { code, userId: account.id })
  assert.equal((await user('access')).entitlement, 'free')
  await user('auth/delete', { email: admin.email }, 403)
  await user('auth/delete', { email: member.email })
  assert.equal((await user('access')).user, null)
  await user('actions/billing.checkout', { planId: product.lifetime.id }, 401)
  const again = await user('auth/register', member)
  assert.notEqual(again.user.id, account.id)
  assert.equal((await user('access')).entitlement, 'free')
})

test('隐私页只读取本浏览器偏好，三语保存后回到独立前台，并尊重 GPC', async (t) => {
  const { api, origin } = await sandboxAccounts(t)
  const url = origin + '/api/acquisition/preferences'
  const initial = await api(new Request(url))
  assert.match(initial.headers.get('cache-control')!, /no-store/)
  assert.equal((await initial.json()).explicit, false)
  for (const [index, lang] of ['zh', 'en', 'ja'].entries()) {
    const response = await api(new Request(url, {
      method: 'POST',
      headers: { origin, 'sec-gpc': '1' },
      body: new URLSearchParams({ measure: '1', referral: '0', lang }),
    }))
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), product.externalApp.privacy[index])
    const cookie = response.headers.getSetCookie().find(value => value.includes('tenon_choices='))!.split(';')[0]
    const result = await api(new Request(url, { headers: { cookie } }))
    assert.deepEqual(await result.json(), { explicit: true, measure: false, referral: false })
  }
  assert.equal((await api(new Request(url, {
    method: 'POST', headers: { origin: 'https://other.invalid' },
    body: new URLSearchParams({ measure: '1', referral: '1', lang: 'ja' }),
  }))).status, 403)
})

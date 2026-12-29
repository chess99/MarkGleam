import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createApi } from '../../saas/src/platform/api.ts'
import { sqliteStore } from '../../saas/src/platform/local.ts'
import { authReturn, appReturn } from '../../saas/src/auth-return.ts'
import { d1Schema } from '../../saas/src/platform/db/bootstrap.ts'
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
    versions: db.prepare('SELECT id FROM schema_migrations ORDER BY id').all(),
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

test('兑换、撤销、删除身份、旧会话与重新注册均由账户服务裁决', async (t) => {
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

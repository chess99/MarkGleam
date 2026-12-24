import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from 'drizzle-orm'
import { access } from './db/repo.ts'
import { sqliteStore } from './local.ts'

test('并发事务不会丢失写入，异常不会提交', async t => {
  const db = await sqliteStore(':memory:')
  t.after(() => db.close())
  await db.atomic([{ query: sql`INSERT INTO app_config VALUES ('test','{}',0)`, expected: 1 }])
  const increment = (fail = false) => access(db, async repo => {
    const [row] = await repo.rows(sql`SELECT updated_at FROM app_config WHERE key='test'`)
    repo.writes.push({ query: sql`UPDATE app_config SET updated_at=${Number(row.updated_at) + 1} WHERE key='test'`, expected: 1 })
    if (fail) throw Error('fail')
  })
  await Promise.all(Array.from({ length: 8 }, () => increment()))
  await assert.rejects(increment(true))
  assert.equal((await db.orm.query.appConfig.findFirst())?.updatedAt, 8)
})

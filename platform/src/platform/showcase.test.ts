import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled } from '../product.ts'
import { write } from './db/select.ts'
import { fixture, origin, other } from './fixtures.ts'
import { sqliteStore } from './local.ts'
import { backup, verify, restore, snapshot } from './backup.ts'
import { publicPageData } from './seo.ts'

test('51 份长投稿按页公开，首屏只带本人投稿摘要', { skip: !enabled('showcase') }, async t => {
  const env = { TENON_SANDBOX: 'true' }
  const { db, register, execute } = await fixture(env)
  t.after(() => db.close())
  const admin = await register(), member = await register(other)
  const marker = '长简介末尾'
  const body = '山'.repeat(3950 - marker.length) + marker
  await write(db, async () => {}, s => {
    s.domain.settings = { signupCredits: 17, signupDays: 7, submissionPrice: 820 }
    for (let i = 0; i < 51; i++) {
      const id = String(i).padStart(2, '0')
      const item = { id, userId: member.user.id, createdAt: Math.floor(i / 2) + 1 }
      s.domain.orders.push({ ...item, planId: 'submission', interval: 'once', amount: 500, credits: 0, status: 'paid' })
      s.domain.submissions.push({ ...item, orderId: id, title: '版画 ' + id, url: 'https://example.org/' + id,
        status: 'approved', body: i === 0 ? body + ' Ink!%_' : body })
    }
  })
  for (const [role, headers, max] of [['访客', {}, 16], ['投稿人', member.headers, 32], ['管理员', admin.headers, 32]] as const) {
    const response = await execute('state', undefined, headers)
    assert.equal(response.status, 200)
    const raw = await response.text()
    t.diagnostic(role + ' /api/state ' + Buffer.byteLength(raw) + ' B')
    assert(Buffer.byteLength(raw) < max * 1024)
    assert(!raw.includes(marker))
    const { data } = JSON.parse(raw)
    assert.deepEqual(data.showcase, [])
    assert.equal(data.submissions.length, role === '投稿人' ? 20 : 0)
  }
  const history = await (await execute('actions/my.submissions', { limit: 1 }, member.headers)).json()
  assert.equal(history.items[0].body, body)
  const page = async (params = '', headers = {}) => {
    const response = await execute('showcase' + params, undefined, headers)
    assert.equal(response.status, 200)
    return response.json()
  }
  const first = await page('?limit=12&offset=0')
  assert.equal(first.total, 51)
  assert.equal(first.items.length, 12)
  assert.equal(first.items[0].id, '50')
  for (const item of first.items) assert.deepEqual(Object.keys(item).sort(), ['body', 'createdAt', 'id', 'title', 'url'])
  for (const headers of [member.headers, admin.headers, { authorization: 'Bearer anonymous' }])
    assert.deepEqual(await page('', headers), first)
  const last = await page('?offset=48')
  assert.deepEqual(last.items.map((item: { id: string }) => item.id), ['02', '01', '00'])
  for (const query of [' 版画 00 ', 'ink!%_', '%', '_', '!']) {
    assert.deepEqual(await page('?query=' + encodeURIComponent(query)), { total: 1, items: [last.items[2]] })
  }
  assert.deepEqual(await page('?query=example.org'), { total: 0, items: [] })
  for (const param of ['limit=0', 'limit=51', 'limit=1.5', 'offset=-1', 'offset=0.1', 'query=' + 'a'.repeat(255)])
    assert.equal((await execute('showcase?' + param)).status, 400)

  const ssr = (path: string) => publicPageData(new URL(path, origin), db, env)
  for (const path of ['/docs', '/pricing', '/welcome', '/privacy']) {
    const data = await ssr(path)
    const raw = JSON.stringify(data)
    assert(raw.length < 16 * 1024 && !raw.includes(marker), path)
    assert.equal(data.showcase, undefined)
    assert.equal(data.state.data.plans.length, ['/pricing','/welcome'].includes(path) ? 3 : 0)
    if (path === '/pricing') assert.equal(data.state.data.signupCredits, 17)
  }
  const explore = await ssr('/showcase')
  assert.deepEqual(explore.showcase, first)
  assert.equal(explore.state.data.submissionPrice, 820)
  assert.deepEqual(explore.state.data.plans, [])
  assert.deepEqual(explore.state.data.showcase, [])
})

test('投稿管理仅限作者和管理员，公开投影排除修改意见；并发决策只生效一次', { skip: !enabled('showcase') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const admin = await register(), author = await register(other)
  const reader = await register({ ...other, email: 'another@example.org' })
  const call = (name: string, args: object, headers: Record<string, string> = {}) => execute('actions/' + name, args, headers)
  const fields = { title: '新刊', url: 'https://example.org/', body: '作品索引', cover: 'weave' }
  const { id, orderId } = await (await call('submission.create', fields, author.headers)).json()
  assert.equal((await call('billing.pay', { orderId }, author.headers)).status, 200)
  for (const headers of [{}, reader.headers, { authorization: 'Bearer unknown' }]) {
    assert((await call('submission.mine', { id }, headers)).status >= 400)
    assert((await call('submission.review', { id, approve: true }, headers)).status >= 400)
  }
  // @module agents
  if (enabled('agents')) {
    const key = await (await call('agent.create', { name: '作者查询', scopes: ['submission.mine'] }, author.headers)).json()
    const headers = { authorization: 'Bearer ' + key.token }
    assert.equal((await call('submission.mine', { id }, headers)).status, 200)
    assert.equal((await call('submission.review', { id, approve: true }, headers)).status, 403)
  }
  // @end
  assert.equal((await call('submission.review', { id, approve: false, reason: '仅作者可见的修改说明' }, admin.headers)).status, 200)
  assert.deepEqual(await (await execute('showcase')).json(), { total: 0, items: [] })
  const rev = { ...fields, id, revision: 1, title: '新刊修订版' }
  assert.equal((await call('submission.resubmit', rev, reader.headers)).status, 404)
  const concurrent = await Promise.all([call('submission.resubmit', rev, author.headers), call('submission.resubmit', rev, author.headers)])
  assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 409])
  assert.equal((await call('submission.review', { id, approve: true, revision: 0 }, admin.headers)).status, 409)
  assert.equal((await call('submission.review', { id, approve: true, revision: 2 }, admin.headers)).status, 200)
  const item = (await (await execute('showcase')).json()).items[0]
  assert.deepEqual(Object.keys(item).sort(), ['body', 'cover', 'createdAt', 'id', 'title', 'url'])
  assert.equal(item.cover, 'weave')
  assert.equal((await call('submission.withdraw', { id, revision: 3 }, author.headers)).status, 200)
  assert.deepEqual(await (await execute('showcase')).json(), { total: 0, items: [] })
  const data = (await (await execute('state', undefined, author.headers)).json()).data
  assert.equal(data.orders.length, 1)
  assert.equal(data.orders[0].status, 'paid')
  assert.equal(data.submissions[0].status, 'withdrawn')
})

test('恢复旧投稿快照：保留订单与公开状态，缺省三列保留为空值', { skip: !enabled('showcase') }, async t => {
  const { db, register, execute } = await fixture()
  const target = await sqliteStore(':memory:')
  t.after(async () => { await db.close(); await target.close() })
  const admin = await register(), author = await register(other)
  const submit = async (op: string, data: object, headers: Record<string,string>) => {
    const res = await execute('actions/' + op, data, headers)
    assert.equal(res.status, 200)
    return res.json()
  }
  const { orderId, id } = await submit('submission.create', { title: '旧项目', url: 'https://example.org/', body: '旧简介' }, author.headers)
  await submit('billing.pay', { orderId }, author.headers)
  await submit('submission.review', { id, approve: true }, admin.headers)
  const password = 'local-fixture-archive-only'
  const archive = verify(await backup(db, password), password)
  // 旧表可随已移除的模块保存在 retained 中。
  const [row] = archive.tables.submissions
  for (const col of ['review_note', 'review_version', 'cover']) delete row[col]
  archive.tables.schema_migrations = archive.tables.schema_migrations.filter(r => !String(r.id).startsWith('0009'))
  archive.retained = { submissions: [row] }
  delete archive.tables.submissions
  await restore(target, archive, true)
  const saved = (await snapshot(target)).submissions[0]
  assert.deepEqual([saved.id, saved.status, saved.order_id, saved.cover, saved.review_note, saved.review_version],
    [id, 'approved', orderId, null, null, null])
})

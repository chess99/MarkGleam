import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled } from '../product.ts'
import { checkDisabled, fixture, read, person, other, restrictedLists } from './fixtures.ts'

test('停用 support 后拒绝操作、隐藏接口并保留数据表', { skip: enabled('support') }, () =>
  checkDisabled('support', 'ticket.open'))

test('运营权限组隔离、并发版本、独立工单与文章权限、账户停用清理',
  { skip: !enabled('support') || !enabled('content') }, async () => {
    const { register, execute, store } = await fixture()
    const owner = await register()
    const staff = await register(other)
    const account = staff.user.id
    const manage = (op: string, data: object) => execute('actions/role.' + op, data, owner.headers)
    const request = (op: string, args = {}) => execute('actions/' + op, args, staff.headers)
    const state = async () => (await execute('state', undefined, staff.headers)).json()
    const ticket = await (await execute('actions/ticket.open', { subject: '申请帮助', body: '正文' }, owner.headers)).json()
    const config = { name: '客服组', scopes: ['ticket.list', 'ticket.respond', 'admin.users'] }
    assert.equal((await execute('actions/role.save', config)).status, 401)
    assert.equal((await request('role.save', config)).status, 403)
    assert.equal((await request('ticket.list')).status, 403)
    assert.deepEqual((await state()).permissions, [])
    for (const scope of ['system.pay', 'admin.read', 'user.update', 'approval.decide', 'role.save', 'billing.refund', 'credits.grant']) {
      assert.equal((await manage('save', { name: scope, scopes: [scope] })).status, 400)
    }
    const role = await (await manage('save', config)).json()
    assert.equal((await manage('save', config)).status, 409)
    assert.equal((await manage('assign', { ...role, userId: owner.user.id, assigned: true })).status, 403)
    const assign = () => manage('assign', { ...role, userId: account, assigned: true })
    const results = await Promise.all([assign(), assign()])
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
    const next = await results.find(r => r.status === 200)!.json()
    const summary = (await (await execute('state', undefined, owner.headers)).json()).admin
    assert.equal(summary.roles[0].memberCount, 1)
    assert(!('memberIds' in summary.roles[0]))
    const roster = await (await execute('actions/admin.accounts', { roleId: role.id }, owner.headers)).json()
    assert.equal(roster.total, 1)
    assert.equal(roster.items[0].id, account)
    assert(roster.items[0].member)
    const staffView = await state()
    assert.equal(staffView.user.role, 'user')
    assert.equal(staffView.admin, undefined)
    assert.equal(staffView.data.admin, undefined)
    assert.deepEqual(staffView.data.tickets, [])
    assert.deepEqual(staffView.permissions.sort(), config.scopes.sort())
    assert.equal((await request('admin.read')).status, 403)
    for (const op of restrictedLists) {
      assert.equal((await request(op)).status, 403)
      assert.equal((await manage('save', { name: op, scopes: [op] })).status, 400)
    }
    const page = await (await request('admin.users')).json()
    assert.ok(!JSON.stringify(page).includes(person.email))
    assert.equal((await request('admin.timeline', { userId: account })).status, 403)
    assert.equal((await request('role.assign', { ...next, userId: account, assigned: false })).status, 403)
    assert.equal((await request('ticket.reply', { ...ticket, body: '绕过权限' })).status, 404)
    const cases = await (await request('ticket.list', { query: '帮助', status: 'open' })).json()
    assert.equal(cases.items[0].messages[0].body, '正文')
    assert(!('email' in cases.items[0]))
    assert.equal((await (await request('ticket.list', { query: person.email })).json()).total, 0)
    assert.equal((await request('ticket.respond', { ...ticket, body: '已回复' })).status, 200)
    assert.equal((await (await request('ticket.list',{status:'replied'})).json()).total,1)
    assert.equal((await (await request('ticket.list',{status:'open'})).json()).total,0)
    assert.equal((await request('ticket.resolve', ticket)).status, 403)
    const post = { title: '文章', slug: 'intro', body: '正文' }
    assert.equal((await request('post.publish', post)).status, 403)
    const edit = await manage('save', { ...next, name: config.name, scopes: ['post.publish', 'ticket.resolve'] })
    assert.equal(edit.status, 200)
    assert.equal((await request('ticket.list')).status, 403)
    assert.equal((await request('ticket.resolve', ticket)).status, 200)
    assert.equal((await request('ticket.resolve', ticket)).status, 409)
    assert.equal((await request('ticket.reopen',ticket)).status,404)
    assert.equal((await request('ticket.reopenAny',ticket)).status,403)
    assert.equal((await execute('actions/ticket.reopen',ticket,owner.headers)).status,200)
    const article = await (await request('post.publish', post)).json()
    assert.ok(article.id)
    assert.equal((await request('post.remove', article)).status, 403)
    assert.equal((await execute('actions/user.update', { id: account, disabled: true }, owner.headers)).status, 200)
    const saved = await read(store)
    assert.deepEqual(saved.roles[0].memberIds, [])
    assert.ok(saved.audit.some(a => a.operation === 'role.assign' && a.roleChange?.userId === account))
    assert.equal((await request('post.publish', post)).status, 401)
  })

test('工单只允许本人或有权限的运营人员访问', { skip: !enabled('support') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register()
  const member = await register(other)
  const ticket = await (await execute('actions/ticket.open', { subject: '查询', body: '私有' }, owner.headers)).json()
  assert.ok(ticket.id)
  assert.equal((await execute('actions/ticket.reply', { ...ticket, body: '越权' }, member.headers)).status, 404)
  assert.equal((await execute('actions/ticket.list', {}, member.headers)).status, 403)
  assert.equal((await (await execute('actions/my.tickets', {}, member.headers)).json()).total, 0)
})

test('ticket deep links fetch only the authenticated owner workspace', {skip:!enabled('support')},async t=>{
  const app=await fixture()
  t.after(()=>app.db.close())
  const owner=await app.register(), another=await app.register(other)
  const first=await app.execute('actions/ticket.open',{subject:'Fixture ticket',body:'private'},owner.headers)
  assert.equal(first.status,200)
  const {id}=await first.json()
  for(const [account,count] of [[owner,1],[another,0]] as const){
    const response=await app.execute('actions/my.tickets',{id,limit:1},account.headers)
    assert.equal(response.status,200)
    const {items,total}=await response.json()
    assert.equal(total,count)
    assert.deepEqual(items.map((v:{id:string})=>v.id),count ? [id] : [])
  }
})

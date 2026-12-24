import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled } from '../product.ts'
import { sql } from 'drizzle-orm'
import { maintain, write } from './db/select.ts'
import { snapshot } from './backup.ts'
import { checkDisabled, fixture, other } from './fixtures.ts'

test('停用 ai 后拒绝操作、隐藏接口并保留数据表', { skip: enabled('ai') }, () =>
  checkDisabled('ai', 'ai.create'))


test('作品下载从本人任务解析固定存储键，返回可保存的实际文件', { skip: !enabled('ai') }, async t => {
  const base = 'https://assets.example/generated'
  const { db, execute, register } = await fixture({ TENON_SANDBOX:'true', IMAGE_PUBLIC_URL:base })
  t.after(()=>db.close())
  const { headers } = await register()
  const { taskId } = await (await execute('actions/ai.create', { kind:'image', prompt:'paper' }, headers)).json()
  assert.equal((await execute('actions/ai.finish', { taskId, success:true }, headers)).status, 200)
  const object = base + '/' + crypto.randomUUID() + '.jpg'
  await db.atomic([{query:sql`UPDATE tasks SET output=${object} WHERE id=${taskId}`,expected:1}])
  const bytes = Uint8Array.of(255,216,255,224)
  const get = t.mock.method(globalThis,'fetch',async (url:URL, options:RequestInit)=>{
    assert.equal(url.href,object); assert.equal(options.redirect,'error'); assert.equal(options.headers,undefined)
    return new Response(bytes)
  })
  const file = await execute('tasks/'+taskId+'/download',undefined,headers)
  assert.equal(get.mock.callCount(),1); assert.equal(file.status,200)
  assert.equal(file.headers.get('content-type'),'image/jpeg')
  assert.equal(file.headers.get('content-disposition'), 'attachment; filename="'+taskId+'.jpg"')
  assert.equal(file.headers.get('cache-control'),'private, no-store')
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()),bytes)
})

test('20 首沙盒音乐仅投影媒体路径，按会话和工作区读取原始作品', {
  skip: !enabled('ai') || !enabled('billing'),
}, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const { headers } = member
  assert.equal((await execute('actions/credits.grant', { userId: member.user.id, amount: 150 }, owner.headers)).status, 200)
  const generate = async (kind: string, prompt: string, session = headers) => {
    const { taskId } = await (await execute('actions/ai.create', { kind, prompt }, session)).json()
    assert.ok(taskId)
    const res = await execute('actions/ai.finish', { taskId, success: true }, session)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { taskId, status: 'succeeded', pending: false })
    return taskId
  }
  let id = ''
  for (let i = 1; i <= 20; i++) id = await generate('music', '清晨的乐曲 ' + i)
  const state = await execute('state', undefined, headers)
  const raw = await state.text()
  t.diagnostic(`20 首沙盒音乐 /api/state ${Buffer.byteLength(raw)} bytes`)
  assert.equal(state.status, 200)
  assert(!raw.includes('data:audio/wav;base64'))
  const { data } = JSON.parse(raw)
  assert.equal(data.tasks.length, 20)
  const path = 'tasks/' + id + '/media.wav'
  assert.equal(data.tasks[0].output, '/api/' + path)
  const page = await (await execute('actions/my.tasks', {}, headers)).json()
  assert.deepEqual(page.items.map((v: { output: string }) => v.output), data.tasks.map((v: { output: string }) => v.output))
  const wav = await execute(path, undefined, headers)
  assert.equal(wav.status, 200)
  assert.equal(wav.headers.get('content-type'), 'audio/wav')
  assert.equal(wav.headers.get('cache-control'), 'private, max-age=3600')
  assert.equal(wav.headers.get('x-content-type-options'), 'nosniff')
  const bytes = Buffer.from(await wav.arrayBuffer())
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE')
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8)
  assert.equal((await execute(path, undefined, owner.headers)).status, 404)
  assert.equal((await execute(path)).status, 401)
  assert.equal((await execute(path, undefined, { ...headers, authorization: 'Bearer test' })).status, 403)
  assert.equal((await execute(path.replace('.wav', '.svg'), undefined, headers)).status, 404)
  const download = 'tasks/'+id+'/download'
  assert.equal((await execute(download,undefined,owner.headers)).status,404)
  assert.equal((await execute(download)).status,401)
  assert.equal((await execute(download,undefined,{...headers,authorization:'Bearer fixture'})).status,403)
  assert.equal((await execute('actions/ai.deleteWork',{taskId:id},owner.headers)).status,404)
  assert.equal((await execute('actions/ai.deleteWork',{taskId:id},headers)).status,200)
  assert.equal((await execute(path,undefined,headers)).status,404)

  const pending = await (await execute('actions/ai.create', { kind: 'music', prompt: '等待' }, headers)).json()
  assert.equal((await execute('tasks/' + pending.taskId + '/media.wav', undefined, headers)).status, 404)
  await execute('actions/ai.finish', { taskId: pending.taskId, success: false }, headers)
  assert.equal((await execute('tasks/' + pending.taskId + '/media.wav', undefined, headers)).status, 404)
  for (const kind of ['image', 'video']) {
    const taskId = await generate(kind, '<script>试验')
    const svg = await execute('tasks/' + taskId + '/media.svg?download=1', undefined, headers)
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml; charset=utf-8')
    assert.match(svg.headers.get('content-disposition')!, /attachment; filename="[^"]+\.svg"/)
    const body = await svg.text()
    assert.match(body, /^<svg/)
    assert(!body.includes('<script>'))
    if (kind === 'video') assert.match(body, /animateTransform/)
  }
  assert(Buffer.byteLength(raw) < 16 * 1024)
  assert.equal((await execute('actions/credits.grant', { userId: owner.user.id, amount: 150 }, owner.headers)).status, 200)
  for (let i = 1; i <= 20; i++) await generate('music', '清晨的乐曲 ' + i, owner.headers)
  const admin = await execute('state', undefined, owner.headers)
  const body = await admin.text()
  const adminView = JSON.parse(body)
  assert.equal(adminView.data.tasks.length, 20)
  const history = await execute('actions/my.timeline', {}, owner.headers)
  assert.equal(history.status, 200)
  const full = (await history.json()).items
  assert.ok(full.some((item: {context?: {kind: string; resourceId?: string}}) =>
    item.context?.kind === 'task.succeeded' && item.context.resourceId,
  ))
  assert.deepEqual(adminView.data.timeline, full.map(
    ({ id, body, createdAt }: {id: string; body: string; createdAt: number}) => ({ id, body, createdAt }),
  ))
  t.diagnostic(`管理员 20 首沙盒音乐 /api/state ${Buffer.byteLength(body)} bytes`)
  assert(Buffer.byteLength(body) < 16 * 1024)
})

test('101 轮对话保留首轮标题，101 个对话均可分页，隔离账户与作用域', {
  skip: !enabled('ai') || !enabled('billing'),
}, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const { headers } = member
  const userId = member.user.id
  const query = async (name: string, input: object) => {
    const response = await execute('actions/' + name, input, headers)
    assert.equal(response.status, 200, name)
    return response.json()
  }
  assert.equal((await execute('actions/credits.grant', { userId, amount: 101 }, owner.headers)).status, 200)
  let id: string | undefined
  const title = '山谷来信 · 第一轮' + '春日'.repeat(22)
  for (let i = 1; i <= 101; i++) {
    const turn = await query('ai.chat', { id, prompt: i === 1 ? title : '第' + i + '轮' })
    id ??= turn.id
    assert.equal(turn.id, id)
    await query('ai.finish', { taskId: turn.taskId, success: true })
  }
  const preview = (await (await execute('state', undefined, headers)).json()).data.conversations[0]
  assert.equal(preview.title, title)
  assert(!('turns' in preview))
  const list = await query('my.conversations', {})
  assert.equal(list.total, 1)
  const chat = list.items[0]
  assert.equal(chat.title, title)
  assert.equal(chat.turnCount, 101)
  assert.deepEqual(preview, chat)
  const recent = await query('my.conversation', { id, limit: 100 })
  const first = await query('my.conversation', { id, offset: 100, limit: 10 })
  assert.equal(recent.total, 101)
  assert.equal(recent.turns.length, 100)
  assert.equal(recent.turns[0].prompt, '第2轮')
  assert.equal(recent.turns.at(-1).prompt, '第101轮')
  assert.equal(recent.title, title)
  assert.equal(first.title, title)
  assert.equal(first.turns.length, 1)
  assert.equal(first.turns[0].prompt, title)
  assert.equal(first.turns[0].createdAt, chat.createdAt)
  assert.equal(recent.turns.at(-1).createdAt, chat.updatedAt)
  assert.deepEqual((await query('my.conversation', { id, offset: 101 })).turns, [])
  assert.equal((await execute('actions/my.conversation', { id }, owner.headers)).status, 404)
  assert.equal((await execute('actions/my.conversation', { id })).status, 401)
  assert.equal((await execute('actions/my.conversations', { userId }, owner.headers)).status, 400)
  if (enabled('agents')) {
    const { token } = await query('agent.create', { name: '只读标题', scopes: ['my.conversations'] })
    const machine = { authorization: 'Bearer ' + token }
    assert.equal((await execute('actions/my.conversations', {}, machine)).status, 200)
    assert.equal((await execute('actions/my.conversation', { id }, machine)).status, 403)
  }
  await write(db, async () => {}, s => {
    for (let i = 0; i < 100; i++) s.domain.tasks.push({
      id: crypto.randomUUID(), conversationId: crypto.randomUUID(), userId, createdAt: chat.updatedAt + 1,
      kind: 'text', style: 'chat', prompt: '新会话' + i, output: '回复', cost: 1, status: 'succeeded', holds: [],
    })
  })
  const page = await query('my.conversations', { limit: 100 })
  assert.equal(page.total, 101)
  assert.equal(new Set(page.items.map((v: { id: string }) => v.id)).size, 100)
  assert.deepEqual((await query('my.conversations', { offset: 100 })).items, [chat])
  t.diagnostic('101 轮首条与标题一致，101 个会话末页可查')
})

test('生产超时只释放一次，过期批次不再返还，其他工作区不受影响', { skip: !enabled('ai') || !enabled('billing') }, async t => {
  const { db, register, execute } = await fixture({ OPENAI_API_KEY: 'fake' })
  t.after(() => db.close())
  const owner = await register()
  const member = await register(other)
  for (const { headers } of [owner, member]) {
    const response = await execute('actions/ai.create', { kind: 'text', prompt: '超时检查' }, headers)
    assert.equal(response.status, 200)
  }
  const id = owner.user.id
  await db.atomic([
    { query: sql`UPDATE tasks SET created_at=1 WHERE user_id=${id}`, expected: 1 },
    { query: sql`UPDATE credit_batches SET expires_at=2 WHERE user_id=${id}`, expected: 1 },
  ])
  await Promise.all([maintain(db), maintain(db)])
  const rows = await snapshot(db)
  assert.equal(rows.tasks.find(r => r.user_id === id)?.status, 'failed')
  assert.equal(rows.tasks.find(r => r.user_id !== id)?.status, 'pending')
  assert.equal(rows.credit_ledger.filter(r => r.type === 'release').length, 1)
  assert.equal(rows.credit_ledger.find(r => r.type === 'release')?.amount, 0)
  assert.equal(rows.credit_ledger.find(r => r.type === 'expire')?.amount, -29)
  for (const row of [...rows.credit_ledger, ...rows.tasks, ...rows.inbox_messages, ...rows.timeline_events])
    assert.equal(rows.workspaces.find(w => w.id === row.workspace_id)?.owner_user_id, row.user_id)
})

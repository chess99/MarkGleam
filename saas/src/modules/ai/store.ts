import queries from './search.ts'
import { loadWallet } from '../billing/platform/db/wallet.ts'
import { downloadWork } from './providers/models.ts'
import { media, mediaType } from './domain/render.ts'
import { historySize } from '../../domain/model.ts'
import type { Task } from './domain/model.ts'
import type { Filter } from '../../domain/query.ts'
import { conversationPage, conversationRows } from './search.ts'
import { creditHolds } from './platform/db/holds.ts'
import { chatStream } from './platform/chat-stream.ts'
import { hasStorage, hasBucket } from './providers/storage.ts'
import { sessionDigest, sessionUser } from '../../platform/auth.ts'
import { read } from '../../platform/db/select.ts'
import { requestSettings } from '../../platform/settings.ts'
import { check, sandbox, throttle } from '../../platform/model.ts'
import { sql } from 'drizzle-orm'
import type { ModuleQuery, ModuleStore } from '../../platform/module.ts'
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

const conversation: ModuleQuery = async ({ q, userId, raw }) =>
  conversationPage(q.repo, await q.space(userId), userId, raw as Filter)

export default {
  name: 'ai',
  search: queries,
  async closeAccount(q, _id, space) {
    check(!(await q.repo.rows(sql`SELECT 1 FROM tasks WHERE workspace_id=${space} AND status='pending' LIMIT 1`)).length,
      '还有进行中的任务，请完成后再删除账户',409)
  },
  creditHolds,
  queries: { 'my.conversations': conversation, 'my.conversation': conversation },
  async page(q, { route }) {
    if (route === '/create') await q.config('signupSettings')
  },
  async workspace(q, { id, workspace, needs, first }) {
    const d = q.s.domain
    if (needs('/create', '/studio')) d.tasks = await first('tasks')
    if (needs('/chat')) {
      const items = await conversationRows(q.repo, workspace, id, historySize + 1)
      d.conversationSummaries = { userId: id, items }
    }
  },
  async prepare(q, name, input, id) {
    const item = text(input.id)
    if (['ai.create', 'ai.finish', 'ai.deleteWork', 'ai.chat', 'ai.deleteChat'].includes(name))
      return loadWallet(q, id, { task: text(input.taskId), chat: item, deleteChat: name === 'ai.deleteChat' })
  },
  bind(s, unit) {
    unit.save('tasks', () => s.domain.tasks, 'replace')
    unit.save('taskHolds', () => s.domain.tasks.flatMap(task =>
      task.holds.map(hold => ({taskId:task.id,...hold}))), 'replace')
  },
  summary: [
    sql`(SELECT COUNT(DISTINCT user_id) FROM tasks WHERE status='succeeded') AS generated`,
  ],
  hasStorage, hasBucket,
  async post({ path, store, env, req, defer }, input) {
    if (path === '/api/ai/stream') return chatStream(store, env, req, input.taskId, defer)
  },
  async route({ path, store, env, req, url }) {
    if (req.method !== 'GET') return
    const file = /^\/api\/tasks\/([\w-]+)\/media\.(svg|wav)$/.exec(path)
    const stored = /^\/api\/tasks\/([\w-]{1,128})\/object\/([a-f0-9-]{36}\.[a-z0-9]{3,4})$/.exec(path)
    const download = /^\/api\/tasks\/([\w-]{1,128})\/download$/.exec(path)
    if ((file && sandbox(env) || stored || download)) {
      check(!req.headers.has('authorization'), '需要浏览器会话', 403)
      const session = await sessionDigest(req)
      const s = await read(store, async q => {
        await q.identity({ session })
        const user = sessionUser(q.s, session)
        check(user, '请先登录', 401)
        q.s.domain.tasks = await q.repo.list<Task>('tasks', sql`WHERE id=${(stored ?? download ?? file)![1]}
          AND workspace_id=${await q.space(user.id)} AND user_id=${user.id}`)
      }, { workspaces: [] })
      const task = s.domain.tasks[0]
      if (stored || download) {
        if(stored)check(task?.output===path,'作品不存在',404)
        check(task, '作品不存在', 404)
        await throttle(store,'download:'+task.userId,30)
        return downloadWork(await requestSettings(store,env),task,!!stored && url.searchParams.get('download')!=='1',req.headers.get('range'))
      }
      check(file && task && mediaType(task) === file[2], '作品不存在', 404)
      const headers = new Headers({
        'content-type': file[2] === 'wav' ? 'audio/wav' : 'image/svg+xml; charset=utf-8',
        'cache-control': 'private, max-age=3600', vary: 'Cookie, Authorization',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      })
      if (url.searchParams.get('download') === '1')
        headers.set('content-disposition', `attachment; filename="${task.id}.${file[2]}"`)
      return new Response(media(task), { headers })
    }
  },
} satisfies ModuleStore

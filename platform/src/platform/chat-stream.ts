import { requestLanguage, errorText } from './request-locale.ts'
import { sql } from 'drizzle-orm'
import { history, sandboxChat } from '../domain/generation.ts'
import { settle } from '../domain/credits.ts'
import { taskTimedOut, type Task } from '../domain/model.ts'
import { streamAnswer } from '../providers/chat-stream.ts'
import { chatModels } from '../providers/types.ts'
import { sessionDigest, sessionUser } from './auth.ts'
import { activeSession } from './identity/session.ts'
import { access } from './db/repo.ts'
import { read, write } from './db/select.ts'
import { check, sandbox, type Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'

const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
type Snapshot = { taskId: string; status: Task['status']; text: string; model: string; error?: string }
function snapshot(t: Task): Snapshot {
  return { taskId:t.id, status:t.status, text:t.status === 'succeeded' ? t.output! : t.status === 'pending' ? t.chatDraft ?? '' : '',
    model:t.chatModel!, ...(t.status === 'failed' && {error:t.error}) }
}

// 请求体仅含已预占的任务编号；不能创建新消息、更改模型、指定所有者或按浏览器声称的结果扣积分。
export async function chatStream(store: RelationalDb, env: Settings, req: Request, id: unknown, defer?: (job: Promise<void>) => void) {
  check(!req.headers.has('authorization'), '需要浏览器会话', 403)
  check(typeof id === 'string' && /^[\w-]{1,80}$/.test(id), '无效任务编号')
  const session = await sessionDigest(req), scope = {workspaces:[]}
  const load = (wallet = false): Parameters<typeof read>[1] => async q => {
    await q.identity({session})
    const user = sessionUser(q.s, session)
    check(user, '请重新登录', 401)
    if (wallet) await q.wallet(user.id, {task:id})
    else await q.taskRows(sql`id=${id} AND workspace_id=${await q.space(user.id)} AND user_id=${user.id}`, false)
  }
  const owned = (s: Awaited<ReturnType<typeof read>>) => {
    const t = s.domain.tasks.find(t => t.id === id && t.userId === sessionUser(s, session)?.id)
    check(t && t.kind === 'text' && t.conversationId && t.chatModel, '对话任务不存在', 404)
    return t
  }
  let t = owned(await read(store, load(), scope))
  const ownerId = t.userId
  const scopedRows = () => sql`user_id=${ownerId} AND ${activeSession(store.kind === 'postgres', session, ownerId)}
    AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id=tasks.workspace_id AND w.owner_user_id=${ownerId} AND w.kind='personal')`
  const observe = async () => {
    const [task] = await access(store, repo => repo.list<Task>('tasks', sql`WHERE id=${id} AND ${scopedRows()}`),scope)
    check(task, '对话任务不可读取', 404)
    return task
  }
  if (t.status === 'pending' && (t.dispatchedAt === undefined || taskTimedOut(t, Date.now()))) {
    const claim = await write(store, load(true), s => {
      const task = owned(s), now = Date.now()
      if (task.status !== 'pending') return {task}
      if (taskTimedOut(task, now)) { settle(s.domain, task, now, false, '等待生成超时'); return {task} }
      if (task.dispatchedAt !== undefined) return {task}
      if (!(sandbox(env) ? task.chatModel === 'sandbox:local' : chatModels(env).includes(task.chatModel!))) {
        task.progress = 'model_unavailable'; settle(s.domain, task, now, false, '所选模型已停用'); return {task}
      }
      task.dispatchedAt = now; task.progress = 'streaming'
      task.provider = task.chatModel!.split(':')[0]
      return { task, messages: history(s.domain,task), demo: sandbox(env) ? sandboxChat(s.domain,task) : undefined }
    }, scope)
    t = claim.task
    if (claim.messages) {
      // 外部请求在领取提交后只发一次。HTTP 观察者断开不终止生成；宿主若被终止，稍后释放预占而不重发。
      const job = (async () => {
        const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 90_000)
        let answer = '', last = 0, at = 0, checkpoints = 0, confirmed = false
        try {
          async function* demo(value: string) {
            const pieces = Array.from(value)
            for (let i=0; i<pieces.length; i+=10) { yield pieces.slice(i,i+10).join(''); await pause(45) }
          }
          const input = claim.demo === undefined ? streamAnswer(env,t.chatModel!,claim.messages!,abort.signal) : demo(claim.demo)
          for await (const delta of input) {
            if (!delta) continue
            if (answer.length + delta.length > 32_000) throw new Error('answer too large')
            answer += delta
            const now = Date.now()
            // 有界检查点，避免每个 token 都写一次 D1。只把已落库的正文交给观察者。
            if (checkpoints<32 && (!last || now-at >= (checkpoints<4 ? 500 : 3500) || answer.length-last >= 2048)) {
              // 同一批次确认所属工作区及本轮领取尚有效；余额只在最后的业务事务中变动。
              await store.atomic([
                {query:sql`UPDATE workspaces SET version=version+1 WHERE id=(SELECT workspace_id FROM tasks WHERE id=${id})`,expected:1},
                {query:sql`UPDATE tasks SET chat_draft=${answer} WHERE id=${id} AND status='pending' AND dispatched_at=${t.dispatchedAt} AND ${scopedRows()}`,expected:1}
              ])
              checkpoints++; last = answer.length; at = now
            }
          }
          confirmed = Boolean(answer.trim())
        } catch { /* 不记录原始响应、提示词、用户信息或密钥。无完整结束帧则释放。 */ }
        finally { clearTimeout(timer); abort.abort() }
        await write(store, load(true), s => {
          const current = owned(s), now = Date.now()
          if (current.status !== 'pending' || current.dispatchedAt !== t.dispatchedAt) return
          const ok = confirmed && !taskTimedOut(current, now)
          if (ok) current.output = answer.trim()
          else current.progress = 'stream_interrupted'
          settle(s.domain, current, now, ok, !ok ? (taskTimedOut(current,now) ? '等待生成超时' : '生成未完整结束，预占已释放') : undefined)
        }, scope)
      })().catch(() => { console.error('对话结算未确认，等待读取或超时核查') })
      defer?.(job)
    }
  }
  const encode = new TextEncoder(), until = Date.now() + 20_000
  let stopped = false, cursor = req.headers.get('last-event-id') ?? '', first = true
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (!stopped) {
        try {
          const task = first ? t : await observe()
          first = false
          if (stopped) return
          const value = snapshot(task), seq = value.status + '-' + value.text.length
          if(value.error) value.error=errorText(value.error,requestLanguage(req))
          // terminal 总是重发：可能上次终帧已收到，但浏览器尚未来得及确认本地状态。
          if (seq !== cursor || value.status !== 'pending') {
            cursor = seq
            controller.enqueue(encode.encode('id: ' + seq + '\nevent: snapshot\ndata: ' + JSON.stringify(value) + '\n\n'))
            if (value.status !== 'pending') { stopped = true; controller.close() }
            return
          }
          if (Date.now() >= until || taskTimedOut(task,Date.now())) { stopped = true; controller.close(); return }
          await pause(350)
        } catch { if (!stopped) { stopped = true; controller.close() }; return }
      }
    },
    cancel() { stopped = true },
  })
  return new Response(body, { headers:{ 'content-type':'text/event-stream; charset=utf-8','cache-control':'private, no-store, no-transform',
    'x-accel-buffering':'no', vary:'Cookie, Authorization' } })
}

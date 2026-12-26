import { loadWallet } from '../../billing/platform/db/wallet.ts'
import { requestLanguage, errorText } from '../../../platform/request-locale.ts'
import { sql } from 'drizzle-orm'
import { history, sandboxChat } from '../domain/generation.ts'
import { settle, taskTimedOut, timeout } from '../domain/settlement.ts'
import type { Task } from '../domain/model.ts'
import { taskRows } from './db/holds.ts'
import { streamAnswer } from '../providers/chat-stream.ts'
import { chatModels } from '../config.ts'
import { sessionDigest, sessionUser } from '../../../platform/auth.ts'
import { read, write } from '../../../platform/db/select.ts'
import { check, sandbox, type Settings } from '../../../platform/model.ts'
import type { RelationalDb } from '../../../platform/storage.ts'

const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
type Snapshot = { taskId: string; status: Task['status']; text: string; model: string; error?: string }
function snapshot(t: Task): Snapshot {
  return { taskId:t.id, status:t.status, text:t.status === 'succeeded' ? t.output! : '',
    model:t.chatModel!, ...(t.status === 'failed' && {error:t.error}) }
}

// 只保留当前一份快照，每个连接最多等待一次唤醒。慢读者直接取得最新快照。
// 实例间只共享已提交的领取和结算，其他实例的浏览器连接按同一任务重连，不派发模型。
type Feed = { current: Snapshot; listeners: Set<() => void>; done: boolean }
const streams = new WeakMap<RelationalDb['atomic'], Map<string, Feed>>()
function publish(feed: Feed, value: Snapshot) {
  feed.current = value
  for (const wake of feed.listeners) wake()
}

function streamResponse(req: Request, initial: Task, feed: Feed | undefined) {
  const encode = new TextEncoder(), language = requestLanguage(req)
  let cursor = req.headers.get('last-event-id') ?? '', stopped = false, wake: (() => void) | undefined
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (!stopped) {
        const value = feed?.current ?? snapshot(initial)
        const seq = value.status + '-' + value.text.length
        if (value.status !== 'pending' || (seq !== cursor && (value.text || !cursor))) {
          cursor = seq
          const frame = value.error ? { ...value, error: errorText(value.error, language) } : value
          controller.enqueue(encode.encode('id: ' + seq + '\nevent: snapshot\ndata: ' + JSON.stringify(frame) + '\n\n'))
          if (value.status !== 'pending') { stopped = true; controller.close() }
          return
        }
        // 其他实例或未确认的终态。限速重连，由下一次鉴权读取持久结果。
        if (!feed || feed.done) {
          await pause(3_000)
          if (!stopped) controller.close()
          return
        }
        const heartbeat = await new Promise<boolean>(resolve => {
          const timer = setTimeout(() => { detach(); resolve(true) }, 12_000)
          const detach = () => { clearTimeout(timer); feed.listeners.delete(wake!); wake = undefined }
          wake = () => { detach(); resolve(false) }
          feed.listeners.add(wake)
        })
        if (heartbeat && !stopped) { controller.enqueue(encode.encode(': keep-alive\n\n')); return }
      }
    },
    cancel() { stopped = true; wake?.() },
  })
  return new Response(body, { headers:{ 'content-type':'text/event-stream; charset=utf-8','cache-control':'private, no-store, no-transform',
    'x-accel-buffering':'no', vary:'Cookie, Authorization' } })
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
    if (wallet) await loadWallet(q, user.id, {task:id})
    else await taskRows(q, sql`id=${id} AND workspace_id=${await q.space(user.id)} AND user_id=${user.id}`, false)
  }
  const owned = (s: Awaited<ReturnType<typeof read>>) => {
    const t = s.domain.tasks.find(t => t.id === id && t.userId === sessionUser(s, session)?.id)
    check(t && t.kind === 'text' && t.conversationId && t.chatModel, '对话任务不存在', 404)
    return t
  }
  let t = owned(await read(store, load(), scope))
  const feeds = streams.get(store.atomic) ?? new Map<string, Feed>()
  streams.set(store.atomic, feeds)
  const key = t.userId + ':' + t.id
  if (t.status === 'pending' && (t.dispatchedAt === undefined || taskTimedOut(t, Date.now()))) {
    const claim = await write(store, load(true), s => {
      const task = owned(s), now = Date.now()
      if (task.status !== 'pending') return {task}
      if (taskTimedOut(task, now)) { timeout(s.domain, task, now); return {task} }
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
      // 结算权限来自已提交的领取记录。退出或轮换会话只影响观察和重连。
      const { userId, dispatchedAt, conversationId, chatModel } = claim.task
      const feed: Feed = { current: snapshot(t), listeners: new Set(), done: false }
      feeds.set(key, feed)
      const job = (async () => {
        const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 90_000)
        let answer = '', last = 0, at = 0, confirmed = false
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
            if (!last || now - at >= 75 || answer.length - last >= 2048) {
              publish(feed, { ...feed.current, text: answer })
              last = answer.length
              at = now
            }
          }
          confirmed = Boolean(answer.trim())
        } catch { /* 不记录原始响应、提示词、用户信息或密钥。无完整结束帧则释放。 */ }
        finally { clearTimeout(timer); abort.abort() }
        const terminal = await write(store, q => loadWallet(q, userId, { task:id }), s => {
          const current = s.domain.tasks.find(item => item.id === id && item.userId === userId)
          check(current && current.kind === 'text' && current.chatModel === chatModel &&
            current.conversationId === conversationId && current.dispatchedAt === dispatchedAt, '对话任务不存在', 404)
          if (current.status !== 'pending') return snapshot(current)
          const now = Date.now()
          if (taskTimedOut(current, now)) timeout(s.domain, current, now)
          else {
            if (confirmed) current.output = answer.trim()
            else current.progress = 'stream_interrupted'
            settle(s.domain, current, now, confirmed, confirmed ? undefined : '生成未完整结束，预占已释放')
          }
          return snapshot(current)
        }, { ...scope, queueKey:userId })
        publish(feed, terminal)
      })().catch(() => { console.error('对话结算未确认，等待读取或超时核查') }).finally(() => {
        feed.done = true
        feeds.delete(key)
        for (const wake of feed.listeners) wake()
      })
      defer?.(job)
      return streamResponse(req, t, feed)
    }
  }
  return streamResponse(req, t, t.status === 'pending' ? feeds.get(key) : undefined)
}

import { failure } from '../../../contracts/messages.ts'
import { reserve } from "../../billing/domain/credits.ts"
import { check, log, mine, owned } from "../../../domain/model.ts"
import type { Context, DomainState, User } from '../../../domain/model.ts'
import type { Task } from './model.ts'
import { operation, str } from "../../../domain/operation.ts"
import { render } from "./render.ts"

export const costs: Record<Task["kind"], number> = { image: 4, text: 1, music: 6, video: 10 }

function submit(s: DomainState, ctx: Context & { user: User }, kind: Task["kind"],
                prompt: string, style = "alpine:3:4", conversationId?: string, chatModel?: string) {
  const { sandbox, now, user, providers } = ctx
  check(sandbox || providers?.replicate?.includes(kind) || (kind === "image" && (providers?.images || providers?.imageProviders?.length)) ||
    (kind === "text" && providers?.models.length), failure('error.ai.unconfigured'), 503)
  const task: Task = { ...owned(user.id, now), kind, prompt, style, conversationId,
    ...(chatModel && { chatModel }), status: "pending", cost: costs[kind], holds: [] }
  reserve(s, task, now)
  s.tasks.unshift(task)
  log(s, user.id, now, { kind: 'task.submitted', resourceId: task.id }, { amount: task.cost })
  return { taskId: task.id }
}

function conversation(s: DomainState, userId: string, id: string) {
  const turns = mine(s.tasks, userId).filter(t => t.conversationId === id)
  check(turns.length, failure('error.conversation.notFound'), 404)
  check(!turns.some(t => t.status === "pending"), failure('error.conversation.pending'), 409)
  return turns
}

export function conversations(tasks: Task[]) {
  const groups = new Map<string, Task[]>()
  for (const t of tasks) {
    if (!t.conversationId) continue
    const group = groups.get(t.conversationId) ?? []
    group.push(t)
    groups.set(t.conversationId, group)
  }
  return Array.from(groups, ([id, group]) => {
    const turns = group.reverse().map(render)
    return { id, title: turns[0].prompt, turnCount: turns.length, createdAt: turns[0].createdAt,
      updatedAt: turns[turns.length - 1].createdAt, turns }
  })
}

export function history(s: DomainState, task: Task) {
  const messages = [{ role: "user", content: task.prompt }]
  if (!task.conversationId) return messages
  let length = task.prompt.length
  for (const prior of mine(s.tasks, task.userId)) {
    if (prior.conversationId !== task.conversationId || prior.status !== "succeeded" || !prior.output) continue
    length += prior.prompt.length + prior.output.length
    if (length > 48000 || messages.length >= 25) break
    messages.unshift({ role: "user", content: prior.prompt }, { role: "assistant", content: prior.output })
  }
  return messages
}

export function sandboxChat(s: DomainState, task: Task) {
  const past = history(s, task).filter(m => m.role === "user").slice(0, -1)
  const topic = Array.from(task.prompt).slice(0, 100).join("")
  if (past.length && /上次|上一|刚才|previous|last/i.test(topic)) return past.at(-1)!.content
  const first = past.length ? Array.from(past[0].content).slice(0, 70).join("") : ""
  return (first ? `延续「${first}」的主题，` : "") +
    `可以将「${topic}」写成一段开场白。\n\n那天清晨，屋檐上的雨刚停。我在窗边摊开一张纸，写下了「${topic}」。`
}

export const generation = [
  operation("user", "ai.create", "提交生成任务并预占积分",
    { kind: str(10, Object.keys(costs)), prompt: str(2000) }, { style: str(80) },
    (s, ctx, a) => submit(s, ctx, a.kind as Task["kind"], a.prompt, a.style)),
  operation("user", "ai.chat", "新建或继续对话", { prompt: str(4000) }, { id: str(), model: str(140) }, (s, ctx, a) => {
    if (a.model) check(ctx.sandbox ? a.model === "sandbox:local" : ctx.providers?.chatModels?.includes(a.model), failure('error.chat.modelUnavailable'), 400)
    if (a.id) conversation(s, ctx.user.id, a.id)
    const id = a.id ?? crypto.randomUUID()
    return { ...submit(s, ctx, "text", a.prompt, "chat", id, a.model), id }
  }),
  operation("user", "ai.deleteWork", "删除本人已结束的作品", { taskId: str() }, {}, (s, ctx, { taskId }) => {
    const item = s.tasks.find(t => t.id === taskId && t.userId === ctx.user.id && !t.conversationId)
    check(item, failure('error.work.notFound'), 404)
    check(item.status !== "pending", failure('error.work.pending'), 409)
    s.tasks = s.tasks.filter(t => t !== item)
    log(s, ctx.user.id, ctx.now, {kind:'task.deleted', resourceId:taskId})
  }, { approval: true }),
  operation("user", "ai.deleteChat", "删除本人对话记录", { id: str() }, {}, (s, ctx, { id }) => {
    const removed = new Set(conversation(s, ctx.user.id, id))
    s.tasks = s.tasks.filter(t => !removed.has(t))
    log(s, ctx.user.id, ctx.now, { kind: 'conversation.deleted' })
  }, { approval: true }),
]

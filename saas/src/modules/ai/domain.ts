import { failure } from '../../contracts/messages.ts'
import { generation, sandboxChat } from './domain/generation.ts'
import { creditHolds, settle, taskResult, taskTimedOut, timeout } from './domain/settlement.ts'
import { check, mine, requireItem } from '../../domain/model.ts'
import { bool, operation, sandbox, str, webUrl } from '../../domain/operation.ts'
import { range, query, readPage } from '../../domain/query.ts'
import type { TenonModule } from '../../domain/module.ts'

const taskId = str()

const actions = [
  ...generation,
  operation("user", "ai.finish", "沙盒完成或取消本人任务", { taskId, success: bool }, {}, (s, ctx, a) => {
    sandbox(ctx)
    const task = requireItem(mine(s.tasks, ctx.user.id).find(t => t.id === a.taskId))
    check(!task.chatModel, failure('error.chat.resumeRequired'), 409)
    if (task.conversationId && a.success) task.output = sandboxChat(s, task)
    settle(s, task, ctx.now, a.success)
    return taskResult(task)
  }),
  operation("system", "system.finish", "登记生成结果", { taskId, success: bool },
    { output: str(32000), error: str(500) }, (s, { now }, a) => {
      const task = requireItem(s.tasks.find(t => t.id === a.taskId))
      if (a.success) {
        check(a.output, failure('error.task.missingResult'))
        // 私有作品只允许本任务名下的站内对象路径，其他站外结果仍要求 HTTPS。
        const local = /^\/api\/tasks\/([\w-]{1,128})\/object\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(?:png|jpg|webp|mp3|wav|mp4)$/.exec(a.output)
        task.output = task.kind === "text" || local?.[1] === task.id ? a.output : webUrl(a.output)
      }
      settle(s, task, now, a.success, a.error)
    }),
]
const queries = [
  operation("user", "my.conversations", "查询本人对话列表", {}, range, (_s, _ctx, args) => args, readPage),
  operation("user", "my.conversation", "查询本人对话轮次", { id: str() }, range, (_s, _ctx, args) => args, {
    read:true,
    outputSchema:{
      type:'object', required:['id','title','turns','total'],
      properties:{id:{type:'string'}, title:{type:'string'}, turns:{type:'array',items:{type:'object'}}, total:{type:'integer'}},
    },
  }),
  query("ai.tasks", "查询任务状态与积分消耗，不返回生成内容", ["pending", "succeeded", "failed"]),
]

export default {
  name: 'ai',
  actions, queries,
  creditHolds,
  beforeWrite(s, ctx, name, input) {
    if (ctx.sandbox) return
    for (const task of s.tasks) {
      if (task.status === 'pending' && taskTimedOut(task, ctx.now) &&
          !(name === 'system.finish' && input.taskId === task.id))
        timeout(s, task, ctx.now)
    }
  },
} satisfies TenonModule

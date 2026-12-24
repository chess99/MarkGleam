import { enabled } from "../product.ts"
import assert from "node:assert/strict"
import test from "node:test"
import { a, b, admin, setup } from "./fixtures.ts"
import { day } from "./model.ts"

test("多批次预占、到期、失败恢复、重复处理和剩余额度竞争", { skip: !enabled("ai") || !enabled("billing") }, () => {
  const { ctx, run, state, generate } = setup()
  run(admin, "credits.grant", { userId: a.id, amount: 2, days: 1 })
  run(admin, "credits.grant", { userId: a.id, amount: 6 })
  const first = generate(), second = generate()
  assert.throws(() => generate())
  assert.equal(state().reserved, 8)
  assert.throws(() => run(b, "ai.finish", { ...first, success: false }))
  ctx.now += day
  run(a, "ai.finish", { ...first, success: false })
  assert.equal(state().balance, 2)
  run(a, "ai.finish", { ...second, success: true })
  assert.throws(() => run(a, "ai.finish", { ...second, success: false }))
  assert.equal(state().reserved, 0)
  assert.equal(state().tasks[0].output, `/api/tasks/${second.taskId}/media.svg`)
})

test("已用积分追缴、取消在途预占、后续发放抵扣以及负债归零", { skip: !enabled("ai") || !enabled("billing") }, () => {
  const { ctx, run, state, order, generate } = setup()
  const first = order()
  run(a, "billing.pay", first)
  run(a, "ai.finish", { ...generate(), success: true })
  const pending = generate()
  run(admin, "billing.refund", first)
  assert.throws(() => run(a, "ai.finish", { ...pending, success: true }))
  assert.equal(state().balance, -4)
  assert.equal(state().reserved, 0)
  run(admin, "credits.grant", { userId: a.id, amount: 10, days: 1 })
  assert.equal(state().balance, 6)
  ctx.now += day
  assert.equal(state().balance, 0)
  run(a, "notification.read")
  assert.equal(state().balance, 0)
})

test("对话上下文按用户隔离，删除后不保留消息，积分账本独立", { skip: !enabled("ai") || !enabled("billing") }, () => {
  const { run, state } = setup()
  run(a, "system.signup")
  const { id, taskId } = run(a, "ai.chat", { prompt: "我的书店叫海风" })
  assert.throws(() => run(a, "ai.chat", { id, prompt: "并发消息" }))
  assert.throws(() => run(a, "ai.deleteChat", { id }))
  run(a, "ai.finish", { taskId, success: true })
  assert.throws(() => run(b, "ai.chat", { id, prompt: "他人请求" }))
  assert.throws(() => run(admin, "ai.deleteChat", { id }))
  const next = run(a, "ai.chat", { id, prompt: "上一句说了什么" })
  run(a, "ai.finish", { taskId: next.taskId, success: true })
  const chat = state().conversations[0]
  assert(chat.turns)
  assert.equal(chat.turns[1].output, "我的书店叫海风")
  assert.equal(state().tasks.length, 0)
  assert.equal(state(admin).conversations.length, 0)
  assert.equal(state().balance, 28)
  run(a, "ai.deleteChat", { id })
  assert.ok(!JSON.stringify(state()).includes("海风"))
  assert.equal(state().balance, 28)
})

test("删除已生成作品不改变积分，不删除别人作品或在途任务", {skip:!enabled("ai")}, () => {
  const {run,state,generate}=setup()
  run(a,'system.signup')
  const task=generate()
  assert.throws(()=>run(a,'ai.deleteWork',task))
  run(a,'ai.finish',{...task,success:true})
  const balance=state().balance
  assert.throws(()=>run(admin,'ai.deleteWork',task))
  run(a,'ai.deleteWork',task)
  assert.equal(state().tasks.length,0); assert.equal(state().balance,balance)
})

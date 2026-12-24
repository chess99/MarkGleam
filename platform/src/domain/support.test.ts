import { enabled } from "../product.ts"
import assert from "node:assert/strict"
import test from "node:test"
import { a, b, admin, setup } from "./fixtures.ts"

test("工单隔离与管理员回复", { skip: !enabled("support") }, () => {
  const { run, state } = setup()
  const ticket = run(a, "ticket.open", { subject: "提问", body: "信息" })
  assert.throws(() => run(b, "ticket.reply", { ...ticket, body: "回复" }))
  run(admin, "ticket.reply", { ...ticket, body: "回复" })
  assert.equal(state(a).tickets[0].status,'replied')
  run(a,'ticket.reply',{...ticket,body:'follow-up'})
  assert.equal(state(a).tickets[0].status,'open')
  run(a, "ticket.close", ticket)
  assert.throws(()=>run(b,'ticket.reopen',ticket))
  assert.throws(()=>run(b,'ticket.reopenAny',ticket))
  run(a,'ticket.reopen',ticket)
  assert.throws(()=>run(a,'ticket.reopen',ticket))
  run(admin,'ticket.resolve',ticket)
  run(admin,'ticket.reopenAny',ticket)
  assert.equal(state(a).tickets[0].status,'open')
  assert.equal(state(null).tickets.length, 0)
  assert.ok(!("tickets" in state(admin).admin!))
  assert.equal(state(a).tickets.length, 1)
})

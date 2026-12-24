import { confirmStripeRefund } from "./commerce.ts"
import { enabled } from "../product.ts"
import assert from "node:assert/strict"
import test from "node:test"
import { a, b, admin, setup } from "./fixtures.ts"

test("投稿修改和下架沿用已付款订单，校验作者、版本、状态与封面", { skip: !enabled("showcase") }, () => {
  const { run, state } = setup()
  const project = { title: "云", url: "https://example.org/", body: "简介", cover: "hills" }
  const { id, orderId } = run(a, "submission.create", project)
  assert.throws(() => run(admin, "submission.review", { id, approve: true }))
  run(a, "billing.pay", { orderId })
  assert.throws(() => run(a, "submission.review", { id, approve: true }))
  assert.throws(() => run(b, "submission.mine", { id }))
  assert.throws(() => run(admin, "submission.review", { id, approve: false }))
  run(admin, "submission.review", { id, approve: false, reason: "请补图例" })
  assert.equal(state().orders[0].status, "paid")
  assert.equal(state(null).showcase.length, 0)
  const correction = { ...project, id, revision: 1, body: "修订说明" }
  assert.throws(() => run(b, "submission.resubmit", correction))
  assert.throws(() => run(a, "submission.resubmit", { ...correction, cover: "custom" }))
  run(a, "submission.resubmit", correction)
  assert.throws(() => run(admin, "submission.review", { id, approve: true }))
  run(admin, "submission.review", { id, approve: true, revision: 2 })
  assert.equal(state(null).showcase[0].cover, "hills")
  assert.equal(state(null).showcase[0].body, "修订说明")
  assert.throws(() => run(b, "submission.withdraw", { id, revision: 3 }))
  run(admin, "submission.unpublish", { id, revision: 3, reason: "链接已更改" })
  assert.equal(state(null).showcase.length, 0)
  assert.equal(state().orders.length, 1)
  assert.equal(state().orders[0].status, "paid")
  run(admin, "billing.refund", { orderId })
  assert.throws(() => run(a, "submission.resubmit", { ...correction, revision: 4 }))
  assert.equal(run(a, "submission.mine", { id }).status, "rejected")
})

test("Stripe 实收退款后撤下已发布的付费展示", { skip: !enabled("billing") || !enabled("showcase") }, () => {
  const { run, records, ctx } = setup()
  const { id, orderId } = run(a, "submission.create", { title: "展品", body: "样本", url: "https://example.org" })
  run(a, "billing.pay", { orderId }); run(admin, "submission.review", { id, approve: true })
  const row = records().orders.find(o => o.id === orderId)!
  row.stripeRefund = { revision: 1, account: "acct_fake", charge: "ch_fake", checkedAt: ctx.now, state: "succeeded" }
  confirmStripeRefund(records(), row, ctx.now)
  assert.equal(row.stripeRefund.effects?.showcase, true)
  assert.equal(records().submissions.find(s => s.id === id)?.status, "rejected")
})

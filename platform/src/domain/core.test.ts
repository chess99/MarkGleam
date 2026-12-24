import assert from "node:assert/strict"
import test from "node:test"
import { a, admin, setup } from "./fixtures.ts"
import { queries } from "./queries.ts"

test("工作区按用户隔离管理数据", () => {
  const { run, state } = setup()
  run(a, "system.signup")
  assert.equal(state(a).timeline.length, 1)
  assert.deepEqual(state(null).timeline, [])
  assert.equal(state(a).admin, undefined)
  assert.equal(run(admin, "workspace.read").admin, undefined)
})

test("查询元数据、管理员授权和分页参数在领域内校验", () => {
  const { run } = setup()
  for (const { meta } of queries) {
    const fields = meta.schema.properties
    assert(fields && typeof fields === "object")
    assert.equal(meta.write, false)
    assert.equal(meta.approval, false)
    assert.throws(() => run(null, meta.name), /请先登录/)
    if (meta.role === "admin") assert.throws(() => run(a, meta.name), /需要管理员权限/)
    const args = meta.name === "my.conversation" ? { id: "x" } : ["admin.timeline", "billing.rights"].includes(meta.name) ? { userId: a.id } : meta.name === "redeem.campaignClaims" ? { campaignId: "x" } : meta.name === "redeem.codeClaims" ? { code: "x" } : {}
    assert.throws(() => run(admin, meta.name, { ...args, limit: 101 }), Object.hasOwn(fields, "limit") ? /参数 limit/ : /未声明的参数/)
    assert.throws(() => run(admin, meta.name, { ...args, offset: -1 }), Object.hasOwn(fields, "offset") ? /参数 offset/ : /未声明的参数/)
  }
  assert.throws(() => run(admin, "admin.timeline"))
  assert.throws(() => run(admin, "admin.timeline", { userId: a.id, offset: -1 }))
})

import { enabled } from "../product.ts"
import assert from "node:assert/strict"
import test from "node:test"
import { a, admin, setup } from "./fixtures.ts"

test("文章可公开读取，工作区不含正文", { skip: !enabled("content") }, () => {
  const { run, state } = setup()
  run(admin, "post.publish", { title: "诗", slug: "poem", body: "星空" })
  assert.ok(!("posts" in state(null)))
  assert.equal(run(a, "post.get", { slug: "poem" }).body, "星空")
})

test("文章分类可选、可清空，最长 40 字符", { skip: !enabled("content") }, () => {
  const { run } = setup()
  const post = { title: "开篇", body: "正文", slug: "intro" }
  const result = run(admin, "post.publish", { ...post, category: "  更新  " })
  assert.equal(result.category, "更新")
  assert.equal(run(a, "post.get", { slug: post.slug }).category, "更新")
  assert.throws(() => run(admin, "post.publish", { ...post, id: result.id, category: "序".repeat(41) }))
  assert.deepEqual(run(admin, "post.publish", { ...post, id: result.id, category: " " }), { id: result.id })
  assert.equal(run(a, "post.get", { slug: post.slug }).category, undefined)
})

import { enabled } from "../product.ts"
import { execute, initial, view, type Context, type User } from "./index.ts"

export const start = Date.UTC(2028, 0, 31)
function user(id: string): User {
  return { id, role: id === "admin" ? "admin" : "user", email: id + "@example.org", verified: true, name: id, createdAt: start }
}
export const [a, b, admin] = ["alice", "bob", "admin"].map(user)
export function setup() {
  let s = initial()
  const ctx: Context = { user: null, now: start, sandbox: true, users: [a, b, admin] }
  function run(actor: User | null, name: string, args = {}) {
    const draft = structuredClone(s)
    const result = execute(draft, { ...ctx, user: actor }, name, args)
    s = JSON.parse(JSON.stringify(draft))
    return result as Record<string, string>
  }
  function state(actor: User | null = a) { return view(s, { ...ctx, user: actor }) }
  function order(planId = "spark") {
    if (!enabled("billing")) throw Error("创建测试订单需要计费模块")
    return { orderId: run(a, "billing.checkout", { planId }).orderId }
  }
  function generate(kind = "image") {
    if (!enabled("ai")) throw Error("创建测试任务需要 AI 模块")
    return run(a, "ai.create", { kind, prompt: "石榴与山" })
  }
  return { ctx, run, state, order, generate, records: () => s }
}

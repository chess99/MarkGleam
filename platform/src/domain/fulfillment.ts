import { check, type DomainState, type Order } from "./model.ts"
import { enabled } from "../product.ts"
import { builtins } from "./fulfillment.modules.ts"

// 只允许同步修改事务草稿。返回 undefined 让类型检查拒绝异步处理器。
export type Fulfillment = {
  id: string
  paid(s: DomainState, order: Order, now: number): undefined
  refunded(s: DomainState, order: Order, now: number): undefined
}

const handlers = new Map<string, Fulfillment>()
for (const handler of builtins(enabled)) registerFulfillment(handler)

// 在应用启动时注册。测试结束后可用返回的函数移除自己的处理器。
export function registerFulfillment(handler: Fulfillment) {
  const { id } = handler
  check(id.trim() && !handlers.has(id), "履约处理器编号为空或已注册")
  handlers.set(id, handler)
  return () => {
    if (handlers.get(id) === handler) handlers.delete(id)
  }
}

export function fulfill(phase: "paid" | "refunded", s: DomainState, order: Order, now: number) {
  for (const handler of handlers.values()) handler[phase](s, order, now)
}

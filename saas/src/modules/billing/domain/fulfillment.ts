import { settlementOwners } from '../../../contracts/modules.ts'
import { failure } from '../../../contracts/messages.ts'
import { check, type DomainState } from '../../../domain/model.ts'
import type { Order } from './model.ts'
import { domainModules } from '../../../domain/modules.ts'
import { enabled } from "../../../product.ts"
import { builtins } from "./fulfillment.modules.ts"

import type { Fulfillment, RefundEffects } from '../../../domain/module.ts'
export type { Fulfillment } from '../../../domain/module.ts'

const handlers = new Map<string, Fulfillment>()

// 在应用启动时注册。测试结束后可用返回的函数移除自己的处理器。
export function registerFulfillment(handler: Fulfillment) {
  const { id } = handler
  check(id.trim() && id.trim() === id && !handlers.has(id) && !builtins(() => true).some(item => item.id === id), failure('error.fulfillment.duplicate'))
  handlers.set(id, handler)
  return () => {
    if (handlers.get(id) === handler) handlers.delete(id)
  }
}

export function canSettle(order: Order) {
  return settlementOwners(order).every(name => domainModules.some(module => module.name === name && module.fulfillment?.length))
}

export function requireSettlement(order: Order) {
  check(canSettle(order), failure('error.fulfillment.missing'), 409)
}

// 退款到达时如果订单尚未发货，只通知明确处理这种情形的模块。
export function fulfill(phase: 'paid' | 'refunded' | 'refundedBeforeGrant', s: DomainState, order: Order, now: number, effects?: RefundEffects) {
  // 只有全额追缴才先撤销在途预占。正式渠道核实退款时，预占仍按原任务结算。
  if (phase === 'refunded' && order.credits &&
      order.stripeRefund?.state !== 'succeeded' && order.checkout?.refund?.state !== 'succeeded') {
    const batch = s.batches.find(b => b.orderId === order.id && !b.refunded)
    if (batch) for (const module of domainModules) module.creditHolds?.cancel(s, batch.userId, batch.id, now)
  }
  // 已安装但停用的模块仍需完成历史订单，不能再给新订单附加可选权益。
  const required = settlementOwners(order)
  for (const handler of [...builtins(key => enabled(key) || required.includes(key)), ...handlers.values()]) {
    if (phase === 'refunded') handler.refunded(s, order, now, effects)
    else handler[phase]?.(s, order, now)
  }
}

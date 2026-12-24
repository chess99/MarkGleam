import { promotionActions, promotionInput } from "./promotions.ts" // @only billing
import { queries } from "./queries.ts"
import { catalogActions, expected, settings } from "./catalog.ts" // @only billing
import { trialActions } from "./trial.ts" // @only billing
import { generation, sandboxChat } from "./generation.ts" // @only ai
import { checkout, pay, refund, subscription } from "./commerce.ts" // @only billing
import { affiliate, allocatePayment, partnerOperations } from "./affiliate.ts" // @only affiliate
import { expire } from "./credits.ts" // @only billing
import { settle } from "./credits.ts" // @only ai
import { check, log, mine, owned, requireItem } from "./model.ts"
import { taskResult, taskTimedOut } from "./model.ts" // @only ai
import type { Context, DomainState, Order } from "./model.ts"
import { bool, int, operation, sandbox, str, webUrl } from "./operation.ts"
import { adminView, workspace } from "./view.ts"
import { publicOrder } from "./view.ts" // @only billing
import { community } from "./community.ts"
import { publishing } from "./showcase.ts" // @only showcase
import { posts } from "./posts.ts" // @only content
import { support } from "./support.ts" // @only support

export { approvalQuote, effectivePrices } from "./catalog.ts" // @only billing
export { delegable } from "./operation.ts"
export { initial } from "./model.ts"
export type { Context, DomainState, User } from "./model.ts"
export { view } from "./view.ts"

const orderId = str() // @only billing
const taskId = str() // @only ai
const id = str()
const approve = bool
const sensitive = { approval: true }

// @module billing
function orderResult(order: Order) {
  return { orderId: order.id, order: publicOrder(order) }
}
// @end

const actions = [
  ...queries,
  ...community,
  ...posts, // @only content
  ...support, // @only support
  ...trialActions, // @only billing
  ...promotionActions, // @only billing
  ...catalogActions, // @only billing
  operation("user", "workspace.read", "读取个人工作区", {}, {}, workspace, { read: true }),
  operation("admin", "site.health", "读取本站队列数量和异常概况（不含用户记录）", {}, {}, () => ({}), { read: true }),
  operation("admin", "admin.read", "读取商品目录和运营概要", {}, {}, adminView, { read: true }),
  // @module billing
  operation("user", "billing.checkout", "创建订单", { planId: str(32) }, { ...expected, ...promotionInput },
    (s, { user, now, providers }, a) => orderResult(checkout(s, user.id, now, a.planId, false, providers?.cnyPrices, a)), sensitive),
  operation("user", "billing.order", "读取本人订单及支付状态", { orderId }, {}, (s, { user }, a) =>
    publicOrder(requireItem(s.orders.find(o => o.userId === user.id && o.id === a.orderId))), { read: true }),
  operation("user", "billing.pay", "沙盒确认本人支付", { orderId }, {}, (s, ctx, a) => {
    sandbox(ctx)
    const order = requireItem(mine(s.orders, ctx.user.id).find(o => o.id === a.orderId))
    check(order.status === "pending", "订单已结算", 409)
    return pay(s, order, ctx.now, "sandbox:" + order.id)
  }, sensitive),
  operation("system", "system.pay", "验证支付后入账",
    { orderId, amount: int(100_000_000), currency: str(3, ["USD", "CNY"]), reference: str(256) }, {}, (s, { now }, a) => {
      const order = requireItem(s.orders.find(o => o.id === a.orderId))
      check(a.currency === (order.currency ?? "USD"), "支付币种不符", 409)
      check(a.amount === order.amount, "支付金额不符", 409)
      return pay(s, order, now, a.reference)
    }),
  operation("user", "billing.cancel", "取消到期续费", {}, {}, (s, { user, now }) => {
    const sub = requireItem(s.subscriptions.find(x => x.userId === user.id))
    check(!sub.stripeId && !sub.providerBinding, "请通过原支付渠道停止自动续费", 409)
    check(sub.expiresAt > now && sub.canceledAt === undefined, "订阅未生效", 409)
    sub.canceledAt = now
    log(s, user.id, now, { kind: 'subscription.renewalStopped', resourceId: sub.id }, "订阅将在本期结束时终止", "已取消续费")
  }, sensitive),
  operation("user", "billing.renew", "创建续费订单", {}, expected, (s, { user, now, providers }, a) => {
    const sub = subscription(s, user.id, now)
    check(sub, "暂无订阅", 409)
    return orderResult(checkout(s, user.id, now, sub.planId, true, providers?.cnyPrices, a))
  }, sensitive),
  operation("admin", "billing.refund", "沙盒全额退款", { orderId }, {}, (s, ctx, a) => {
    sandbox(ctx)
    return refund(s, requireItem(s.orders.find(o => o.id === a.orderId)), ctx.now)
  }),
  operation("system", "system.refund", "全额退款入账", { orderId }, {}, (s, { now }, a) =>
    refund(s, requireItem(s.orders.find(o => o.id === a.orderId)), now)),
  // @end

  // @module ai
  ...generation,
  operation("user", "ai.finish", "沙盒完成或取消本人任务", { taskId, success: bool }, {}, (s, ctx, a) => {
    sandbox(ctx)
    const task = requireItem(mine(s.tasks, ctx.user.id).find(t => t.id === a.taskId))
    check(!task.chatModel, "请从对话流恢复本轮", 409)
    if (task.conversationId && a.success) task.output = sandboxChat(s, task)
    settle(s, task, ctx.now, a.success)
    return taskResult(task)
  }),
  operation("system", "system.finish", "登记生成结果", { taskId, success: bool },
    { output: str(32000), error: str(500) }, (s, { now }, a) => {
      const task = requireItem(s.tasks.find(t => t.id === a.taskId))
      if (a.success) {
        check(a.output, "缺少任务结果")
        task.output = task.kind === "text" ? a.output : webUrl(a.output)
      }
      settle(s, task, now, a.success, a.error)
    }),
  // @end

  // @module affiliate
  ...partnerOperations,
  operation("user", "affiliate.withdraw", "申请佣金提现，金额为美元分",
    { amount: int(10_000_000), account: str(200) }, {}, (s, { user, now }, a) => {
      const account = affiliate(s, user.id, now)
      check(a.amount >= account.policy.minimum, "低于起提金额", 409)
      check(a.amount <= account.available, "可提现佣金不足", 409)
      const w = { ...owned(user.id, now), ...a, status: "pending" as const }
      s.withdrawals.unshift(w)
      s.events.push({ eventType: "affiliate.withdraw", userId: user.id, aggregateId: w.id, occurredAt: now,
        facts: { actorId: user.id, amount: w.amount, currency: "USD" } })
      log(s, user.id, now, { kind: 'withdrawal.requested', resourceId: w.id }, "提现申请已提交", "等待审核")
      return { id: w.id }
    }, sensitive),
  operation("admin", "affiliate.decide", "确认已打款或退回提现申请", { id, approve }, { reference: str(120) }, (s, { now, user, sandbox }, a) => {
    const w = requireItem(s.withdrawals.find(x => x.id === a.id))
    check(w.status === "pending", "申请已处理", 409)
    if (a.approve) {
      check(sandbox || a.reference, "请提供已完成的线下打款流水号")
      check(affiliate(s, w.userId, now).available >= 0, "可提现佣金不足", 409)
      allocatePayment(s, w, user.id, now, a.reference)
    }
    w.status = a.approve ? "paid" : "rejected"
    log(s, w.userId, now, { kind: a.approve ? 'withdrawal.paid' : 'withdrawal.rejected', resourceId: w.id }, a.approve ? "提现已打款" : "申请已驳回，佣金已退回", "提现状态变更")
  }, { browserOnly:true }),
  // @end

  ...publishing, // @only showcase
]

export const operations = actions.map(a => a.meta)

export function execute(s: DomainState, ctx: Context, name: string, input: Record<string, unknown>): unknown {
  const action = requireItem(actions.find(a => a.meta.name === name))
  if (action.meta.write) {
    expire(s, ctx.now) // @only billing
    // @module ai
    if (!ctx.sandbox) {
      for (const task of s.tasks) {
        if (task.status === "pending" && taskTimedOut(task, ctx.now) &&
            !(name === "system.finish" && input.taskId === task.id)) {
          settle(s, task, ctx.now, false, "等待生成超时")
        }
      }
    }
    // @end
  }
  return action.run(s, ctx, input)
}

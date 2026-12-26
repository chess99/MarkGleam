import { failure, message } from '../../contracts/messages.ts'
import { credits, expire, grant, deduct } from './domain/credits.ts'
import { subscription as renew } from './domain/subscription.ts'
import { checkPlanApproval, approvalQuote, catalogActions, expected, requireSales, settings } from './domain/catalog.ts'
import { promotionActions, promotionInput } from "./domain/promotions.ts"
import { trialActions } from "./domain/trial.ts"
import { checkout, pay, refund, subscription } from "./domain/commerce.ts"
import { orderOutput, checkoutOutput } from './domain/response.ts'
import { publicOrder } from './domain/view.ts'
import { check, day, log, mine, requireItem } from '../../domain/model.ts'
import type { Order } from './domain/model.ts'
import { int, operation, sandbox, str } from '../../domain/operation.ts'
import { filters, page, query, readPage } from '../../domain/query.ts'
import type { TenonModule } from '../../domain/module.ts'

const orderId = str()
function orderResult(order: Order) {
  return { orderId: order.id, order: publicOrder(order) }
}
const id = str(), amount = int()
const sensitive = { approval: true }

const actions = [
  ...trialActions,
  ...promotionActions,
  ...catalogActions,
  operation("user", "billing.checkout", "创建订单", { planId: str(32) }, { ...expected, ...promotionInput },
    (s, ctx, a) => {
      requireSales(ctx)
      return orderResult(checkout(s, ctx.user.id, ctx.now, a.planId, false, ctx.providers?.cnyPrices, a))
    }, { ...sensitive, checkApproval:checkPlanApproval, outputSchema:checkoutOutput }),
  operation("user", "billing.order", "读取本人订单及支付状态", { orderId }, {}, (s, { user }, a) =>
    publicOrder(requireItem(s.orders.find(o => o.userId === user.id && o.id === a.orderId))), { read: true, workspaceRead: true, outputSchema:orderOutput }),
  operation("user", "billing.pay", "沙盒确认本人支付", { orderId }, {}, (s, ctx, a) => {
    sandbox(ctx)
    const order = requireItem(mine(s.orders, ctx.user.id).find(o => o.id === a.orderId))
    check(order.status === "pending", failure('error.order.settled'), 409)
    return pay(s, order, ctx.now, "sandbox:" + order.id)
  }, sensitive),
  operation("system", "system.pay", "验证支付后入账",
    { orderId, amount: int(100_000_000), currency: str(3, ["USD", "CNY"]), reference: str(256) }, {}, (s, { now }, a) => {
      const order = requireItem(s.orders.find(o => o.id === a.orderId))
      check(a.currency === (order.currency ?? "USD"), failure('error.payment.currencyMismatch'), 409)
      check(a.amount === order.amount, failure('error.payment.amountMismatch'), 409)
      return pay(s, order, now, a.reference)
    }),
  operation("user", "billing.cancel", "取消到期续费", {}, {}, (s, { user, now }) => {
    const sub = requireItem(s.subscriptions.find(x => x.userId === user.id))
    check(!sub.stripeId && !sub.providerBinding, failure('error.subscription.originalProvider'), 409)
    check(sub.expiresAt > now && sub.canceledAt === undefined, failure('error.subscription.inactive'), 409)
    sub.canceledAt = now
    log(s, user.id, now, { kind: 'subscription.renewalStopped', resourceId: sub.id }, undefined, 'title.canceled')
  }, sensitive),
  operation("user", "billing.renew", "创建续费订单", {}, expected, (s, ctx, a) => {
    requireSales(ctx)
    const { user, now, providers } = ctx
    const sub = subscription(s, user.id, now)
    check(sub, failure('error.subscription.notFound'), 409)
    return orderResult(checkout(s, user.id, now, sub.planId, true, providers?.cnyPrices, a))
  }, { ...sensitive, checkApproval:checkPlanApproval, outputSchema:checkoutOutput }),
  operation("admin", "billing.refund", "沙盒全额退款", { orderId }, {}, (s, ctx, a) => {
    sandbox(ctx)
    return refund(s, requireItem(s.orders.find(o => o.id === a.orderId)), ctx.now)
  }),
  operation("system", "system.refund", "全额退款入账", { orderId }, {}, (s, { now }, a) =>
    refund(s, requireItem(s.orders.find(o => o.id === a.orderId)), now)),
  operation("admin", "credits.grant", "为指定用户发放积分", { userId: id, amount },
    { reason: str(200), days: int(3650) }, (s, { now, users }, a) => {
      const user = requireItem(users.find(u => u.id === a.userId))
      grant(s, user.id, now, a.amount, a.reason ? message('ledger.note', { name: a.reason }) : message('ledger.admin'), a.days ? now + a.days * day : undefined)
      log(s, user.id, now, { kind: 'credits.granted' }, { amount: a.amount }, 'title.grant')
    }),
  operation("admin", "credits.deduct", "扣除指定用户的可用积分，不影响预占", { userId:id, amount, reason:str(200) }, {},
    (s, { now,users }, a) => {
      const user=requireItem(users.find(u=>u.id===a.userId))
      const id=deduct(s,user.id,now,a.amount,a.reason)
      log(s,user.id,now,{ kind:'credits.deducted',resourceId:id }, { amount: a.amount }, 'title.deduct')
      return { id, amount:a.amount }
    }),
]
const queries = [
  operation("admin", "billing.plans", "查询商品目录", {}, page, (_s, _ctx, a) => a, readPage),
  operation("user", "my.rights", "查询本人的权益变动", {}, page, (_s, { user }, a) => ({ ...a, userId: user.id }), readPage),
  operation("admin", "billing.rights", "按账户查询权益变动", { userId: str() }, page, (_s, _ctx, a) => a, readPage),
  operation("admin","billing.promotions","查询商品促销码",{},page,(_s,_ctx,a)=>a,readPage),
  operation("admin", "billing.orders", "查询订单状态和金额，支持按订单 ID 精确筛选", {},
    { ...filters, status: str(10, ["pending", "paid", "refunded"]), orderId: str() }, (_s, _ctx, a) => a, readPage),
  operation("admin", "billing.periodReport", "按入账事件日期及币种比较两个等长期间",
    { start: str(10), end: str(10), zone: str(20, ["UTC", "Asia/Shanghai"]) }, {}, (_s, _ctx, a) => a, { read:true }),
  ...([
    ['billing.subscriptions', '全站已登记的订阅', ['active','ending','expired']],
    ['billing.creditLedger', '全站积分流水和已生效的到期', ['grant','reserve','consume','release','expire','refund','revoke','deduct']],
  ] as const).map(([name, title, statuses]) => operation("admin", name, title, {},
    { ...filters, status: str(16, [...statuses]) }, (_s,_ctx,a) => a, { ...readPage, browserOnly: true })),
  operation("admin", "billing.signupCohorts", "按注册日比较完整观察窗内的账户转化",
    { start: str(10), end: str(10), zone: str(20, ["UTC", "Asia/Shanghai"]), days: int(90) }, { source: str(32), country: str(7) },
    (_s,_ctx,a) => a, { read:true, browserOnly: true }),
  query("billing.payments", "查询支付记录，包括后续退回的付款", ["paid", "refunded"]),
  query("billing.refunds", "查询全额退款记录", ["refunded"]),
]

export default {
  name: 'billing',
  actions, queries, approvalQuote,
  fulfillment: [renew, credits],
  signup(s, user, now) {
    const { signupCredits, signupDays } = settings(s)
    if (signupCredits) {
      grant(s, user.id, now, signupCredits, message('ledger.signup'), now + signupDays * day)
      log(s, user.id, now, { kind: 'account.signup' }, { amount: signupCredits, days: signupDays }, 'title.welcome')
      return true
    }
  },
  beforeWrite(s, ctx) {
    if (s.batches.length) expire(s, ctx.now)
  },
} satisfies TenonModule

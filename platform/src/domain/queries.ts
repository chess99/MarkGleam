import { int, operation, str } from "./operation.ts"

const range = { offset: int(Number.MAX_SAFE_INTEGER, 0), limit: int(100) }
const page = { query: str(254), ...range }
const history = {
  orders: "订单", ledger: "积分流水", // @only billing
  tasks: "作品", // @only ai
  tickets: "工单及消息", // @only support
  notifications: "通知", timeline: "时间线",
  withdrawals: "提现记录", // @only affiliate
  submissions: "投稿", // @only showcase
}
export type HistoryKey = keyof typeof history
export const historyKeys = Object.keys(history) as HistoryKey[]
const filters = { ...page, userId: str() }
const read = { read: true }
export type Filter = { campaignId?: string; code?: string; id?: string; orderId?: string; category?: string; query?: string; userId?: string; roleId?: string; offset?: number; limit?: number; status?: string }

// 在统一的操作入口完成授权和参数规范化，检索由仓储执行。
function query(name: string, description: string, states: string[]) {
  return operation("admin", name, description, {}, { ...filters, status: str(10, states) },
    (_s, _ctx, args) => args, read)
}
export const queries = [
  // @module ai
  operation("user", "my.conversations", "查询本人对话列表", {}, range, (_s, _ctx, args) => args, read),
  operation("user", "my.conversation", "查询本人对话轮次", { id: str() }, range, (_s, _ctx, args) => args, read),
  // @end
  // @module agents
  operation("user", "my.agents", "查询本人访问令牌", {}, { ...range, status: str(10, ["active", "revoked", "expired"]) },
    (_s, _ctx, args) => args, read),
  // @end
  ...historyKeys.map(key => operation("user", "my." + key, "查询本人" + history[key], {}, String(key) === "tickets" ? {...range, id:str()} : range,
    (_s, _ctx, args) => args, read)),
  operation("admin", "admin.accounts", "查询账户详情及权限组成员关系", {},
    { ...filters, roleId: str(), status: str(10, ["verified", "unverified", "disabled"]) }, (_s, _ctx, a) => a, read),
  operation("admin", "admin.roles", "查询权限组和成员数", {}, page, (_s, _ctx, a) => a, read),
  operation("admin", "admin.activity", "查询全站业务时间线", {}, filters, (_s, _ctx, a) => a, read),
  operation("user", "post.list", "查询已发布的文章摘要", {}, { ...page, category: str(40) }, (_s, _ctx, a) => a, read), // @only content
  operation("admin", "billing.plans", "查询商品目录", {}, page, (_s, _ctx, a) => a, read), // @only billing
  query("submission.list", "查询投稿及审核状态", ["unpaid", "pending", "approved", "rejected", "correction", "withdrawn"]), // @only showcase
  // @module affiliate
  operation("admin", "affiliate.applications", "查询渠道申请、状态和审核意见", {}, { ...page, status: str(10, ["pending","approved","rejected"]) },
    (_s, _ctx, a) => a, { ...read, browserOnly: true }),
  operation("admin", "affiliate.payoutExport", "导出指定申请日期内的提现记录，不含收款账户",
    { start: str(10), end: str(10), zone: str(20, ["UTC", "Asia/Shanghai"]) }, {}, (_s, _ctx, a) => a, { ...read, browserOnly: true }),
  operation("admin", "affiliate.lines", "按订单查看佣金、渠道与打款分配", {}, { ...page, userId: str() }, (_s, _ctx, a) => a, { ...read, browserOnly: true }),
  operation("user", "affiliate.myLines", "查询本人佣金，不含买家账户", {}, page, (_s, {user}, a) => ({...a, userId: user.id}), read),
  // @end
  // @module affiliate
  operation("admin", "affiliate.withdrawals", "查询提现申请（含收款账户）", {}, { ...filters, status: str(10, ["pending","paid","rejected"]) },
    (_s, _ctx, a) => a, { ...read, browserOnly: true }),
  // @end
  operation("admin", "redeem.list", "查询兑换码及使用次数", {}, { ...page, campaignId: str() }, (_s, _ctx, a) => a, read), // @only billing
  // @module billing
  operation("user", "my.rights", "查询本人的权益变动", {}, page, (_s, { user }, a) => ({ ...a, userId: user.id }), read),
  operation("admin", "billing.rights", "按账户查询权益变动", { userId: str() }, page, (_s, _ctx, a) => a, read),
  operation("admin","billing.promotions","查询商品促销码",{},page,(_s,_ctx,a)=>a,read),
  operation("admin", "redeem.campaigns", "查询兑换活动", {}, page, (_s, _ctx, a) => a, read),
  operation("admin", "redeem.codeClaims", "查询一枚兑换码的领取记录及撤销状态", { code: str() }, page,
    (_s, _ctx, a) => a, { ...read, browserOnly: true }),
  operation("admin", "redeem.campaignClaims", "查询指定兑换活动的领取记录", { campaignId: str() }, page,
    (_s, _ctx, a) => a, read),
  // @end
  query("approval.list", "查询审批请求及报价", ["pending", "approved", "rejected"]), // @only agents
  operation("admin", "audit.list", "查询审计记录", {}, filters, (_s, _ctx, a) => a, read),
  operation("admin", "delivery.list", "查询通知投递状态", {},
    { ...page, status: str(10, ["pending", "failed", "sent"]) }, (_s, _ctx, a) => a, read),
  query("agent.list", "查询访问令牌及授权范围", ["active", "revoked", "expired"]), // @only agents
  query("ticket.list", "查询客服工单及消息正文", ["open", "replied", "closed"]), // @only support
  query("admin.users", "按编号、昵称或完整邮箱查询用户，邮箱脱敏", ["verified", "unverified"]),
  operation("admin", "admin.timeline", "按用户编号查询单个用户的业务时间线", { userId: str() }, page,
    (_s, _ctx, args) => args, read),
  query("ai.tasks", "查询任务状态与积分消耗，不返回生成内容", ["pending", "succeeded", "failed"]), // @only ai
  // @module billing
  operation("admin", "billing.orders", "查询订单状态和金额，支持按订单 ID 精确筛选", {},
    { ...filters, status: str(10, ["pending", "paid", "refunded"]), orderId: str() }, (_s, _ctx, a) => a, read),
  operation("admin", "billing.periodReport", "按入账事件日期及币种比较两个等长期间",
    { start: str(10), end: str(10), zone: str(20, ["UTC", "Asia/Shanghai"]) }, {}, (_s, _ctx, a) => a, read),
  ...([
    ['billing.subscriptions', '全站已登记的订阅', ['active','ending','expired']],
    ['billing.creditLedger', '全站积分流水和已生效的到期', ['grant','reserve','consume','release','expire','refund','revoke','deduct']],
  ] as const).map(([name, title, statuses]) => operation("admin", name, title, {},
    { ...filters, status: str(16, [...statuses]) }, (_s,_ctx,a) => a, { ...read, browserOnly: true })),
  operation("admin", "billing.signupCohorts", "按注册日比较完整观察窗内的账户转化",
    { start: str(10), end: str(10), zone: str(20, ["UTC", "Asia/Shanghai"]), days: int(90) }, { source: str(32), country: str(7) },
    (_s,_ctx,a) => a, { ...read, browserOnly: true }),
  query("billing.payments", "查询支付记录，包括后续退回的付款", ["paid", "refunded"]),
  query("billing.refunds", "查询全额退款记录", ["refunded"]),
  // @end
]

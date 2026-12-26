import { int, operation, str } from "./operation.ts"

export const range = { offset: int(Number.MAX_SAFE_INTEGER, 0), limit: int(100) }
export const page = { query: str(254), ...range }
const history = {
  orders: "订单", ledger: "积分流水",
  tasks: "作品",
  tickets: "工单及消息",
  notifications: "通知", timeline: "时间线",
  withdrawals: "提现记录",
  submissions: "投稿",
}
export type HistoryKey = keyof typeof history
export type FirstPage = <T>(key: HistoryKey | 'conversations', rows: T[]) => T[]
export const histories = history
export const filters = { ...page, userId: str() }
export const read = { read: true }
export const pageOutput = (items: Record<string,unknown> = {type:'object'}) => ({
  type:'object', required:['items','total'],
  properties:{items:{type:'array',items}, total:{type:'integer',minimum:0}},
})
export const readPage = { read:true, outputSchema:pageOutput() }
export type Filter = { campaignId?: string; code?: string; id?: string; orderId?: string; category?: string; query?: string; userId?: string; roleId?: string; offset?: number; limit?: number; status?: string }

// 在统一的操作入口完成授权和参数规范化，检索由仓储执行。
export function query(name: string, description: string, states: string[]) {
  return operation("admin", name, description, {}, { ...filters, status: str(10, states) },
    (_s, _ctx, args) => args, readPage)
}

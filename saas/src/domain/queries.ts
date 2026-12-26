import { orderOutput } from '../modules/billing/domain/response.ts'
import { operation, str } from './operation.ts'
import { histories as history, type HistoryKey, filters, page, range, query, pageOutput, readPage } from './query.ts'
import { domainModules } from './modules.ts'
export type { Filter, HistoryKey } from './query.ts'

export const historyKeys = Object.keys(history) as HistoryKey[]
export const queries = [
  ...domainModules.flatMap(module => module.queries),
  ...historyKeys.map(key => operation("user", "my." + key, "查询本人" + history[key], {}, String(key) === "tickets" ? {...range, id:str()} : range,
    (_s, _ctx, args) => args, key === 'orders' ? {read:true,outputSchema:pageOutput(orderOutput)} : readPage)),
  operation("admin", "admin.accounts", "查询账户详情及权限组成员关系", {},
    { ...filters, roleId: str(), status: str(10, ["verified", "unverified", "disabled"]) }, (_s, _ctx, a) => a, readPage),
  operation("admin", "admin.roles", "查询权限组和成员数", {}, page, (_s, _ctx, a) => a, readPage),
  operation("admin", "admin.activity", "查询全站业务时间线", {}, filters, (_s, _ctx, a) => a, readPage),
  operation("admin", "audit.list", "查询审计记录", {}, filters, (_s, _ctx, a) => a, readPage),
  operation("admin", "delivery.list", "查询通知投递状态", {},
    { ...page, status: str(10, ["pending", "failed", "sent"]) }, (_s, _ctx, a) => a, readPage),
  query("admin.users", "按编号、昵称或完整邮箱查询用户，邮箱脱敏", ["verified", "unverified"]),
  operation("admin", "admin.timeline", "按用户编号查询单个用户的业务时间线", { userId: str() }, page,
    (_s, _ctx, args) => args, readPage),
]

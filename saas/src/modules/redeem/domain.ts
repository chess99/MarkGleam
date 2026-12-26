import { operation, str } from '../../domain/operation.ts'
import { page, readPage } from '../../domain/query.ts'
import type { TenonModule } from '../../domain/module.ts'
import { actions, approvalQuote } from './domain/redemption.ts'

const queries = [
  operation("admin", "redeem.list", "查询兑换码及使用次数", {}, { ...page, campaignId: str() }, (_s, _ctx, a) => a, readPage),
  operation("admin", "redeem.campaigns", "查询兑换活动", {}, page, (_s, _ctx, a) => a, readPage),
  operation("admin", "redeem.codeClaims", "查询一枚兑换码的领取记录及撤销状态", { code: str() }, page,
    (_s, _ctx, a) => a, { ...readPage, browserOnly: true }),
  operation("admin", "redeem.campaignClaims", "查询指定兑换活动的领取记录", { campaignId: str() }, page,
    (_s, _ctx, a) => a, readPage),
]

export default { name: 'redeem', actions, queries, approvalQuote } satisfies TenonModule

import { operation, str } from '../../domain/operation.ts'
import { range, query, readPage } from '../../domain/query.ts'
import type { TenonModule } from '../../domain/module.ts'

const queries = [
  operation("admin", "my.agents", "查询本人访问令牌", {}, { ...range, status: str(10, ["active", "revoked", "expired"]) },
    (_s, _ctx, args) => args, readPage),
  query("approval.list", "查询审批请求及报价", ["pending", "approved", "rejected"]),
  query("agent.list", "查询访问令牌及授权范围", ["active", "revoked", "expired"]),
]

export default {
  name: 'agents',
  actions: [], queries,
} satisfies TenonModule

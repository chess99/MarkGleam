import { support } from "./domain/support.ts"
import { query } from '../../domain/query.ts'
import type { TenonModule } from '../../domain/module.ts'

const queries = [
  query("ticket.list", "查询客服工单及消息正文", ["open", "replied", "closed"]),
]

export default {
  name: 'support',
  actions: support, queries,
} satisfies TenonModule

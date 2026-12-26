import { orderQuote } from '../billing/domain/catalog.ts'
import { submission, publishing } from './domain/showcase.ts'
import { query } from '../../domain/query.ts'
import type { TenonModule } from '../../domain/module.ts'

const queries = [
  query("submission.list", "查询投稿及审核状态", ["unpaid", "pending", "approved", "rejected", "correction", "withdrawn"]),
]

export default {
  name: 'showcase',
  actions: publishing, queries,
  fulfillment: [submission],
  approvalQuote: (s, name, input, result) =>
    name === 'submission.create' ? orderQuote(s, input, result) : undefined,
} satisfies TenonModule

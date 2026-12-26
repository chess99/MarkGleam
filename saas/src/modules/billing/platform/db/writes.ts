import { sql } from 'drizzle-orm'
import type { UnitOfWork } from '../../../../platform/db/repo.ts'

export function registerBillingWrites(unit: UnitOfWork) {
  unit.registerWrites('plans', {
    parent: true,
    async prepareInsert(row, read, seeding) {
      if (seeding) return
      const [last] = await read(sql`SELECT COALESCE(MAX(sort_order), -1) AS n FROM plans`)
      row.sort_order = Number(last.n) + 1
    },
  })
  unit.registerWrites('subscriptions', { parent: true })
  unit.registerWrites('creditBatches', {
    update({ before, after, where }) {
      const debit = Number(before.remaining) - Number(after.remaining)
      if (debit > 0) where.append(sql` AND remaining >= ${debit}`)
      where.append(sql` AND remaining = ${before.remaining} AND spent = ${before.spent}`)
    },
  })
}

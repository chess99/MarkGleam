import { checkChanges, validate, type RelationalDb, type Row, type Unit } from '../db/runtime.ts'
import type { IdentityConfig } from './config.ts'
import type { SQL } from 'drizzle-orm'

// 每个认证处理器独享一个适配器。事务内的认证钩子必须复用同一连接，否则无法读取刚创建的用户。
export function identityDatabase(root: RelationalDb) {
  if (root.kind === 'd1') return { database: root.orm, current: () => root as RelationalDb, transaction: false }
  const databaseRoot = root
  let current: RelationalDb = root
  async function enlist<T>(tx: unknown, unit: Unit, work: (value: unknown) => Promise<T>) {
    const wake: string[] = []
    const policy = root.policy && { ...root.policy, afterCommit: (ids: string[]) => { wake.push(...ids) } }
    current = { ...databaseRoot, enlisted:true, policy, unit: fn => fn(unit), read: fn => fn(unit.rows) }
    try { return { result: await work(tx), wake } }
    finally { current = root }
  }
  async function transaction<T>(work: (value: unknown) => Promise<T>) {
    const { result, wake } = await (root.kind === 'sqlite'
      ? root.orm.transaction(tx => enlist(tx, root.sqliteUnit(), work))
      : root.kind === 'postgres'
        ? root.orm.transaction(tx => enlist(tx, {
          rows: async query => (await tx.execute(query)).rows,
          async apply(writes) {
            validate(writes)
            for (const w of writes) checkChanges((await tx.execute(w.query)).rowCount, w.expected)
          },
        }, work))
        : root.orm.transaction(tx => enlist(tx, {
          rows: (query: SQL) => tx.all<Row>(query),
          async apply(writes) {
            validate(writes)
            for (const w of writes) checkChanges((await tx.run(w.query)).rowsAffected, w.expected)
          },
        }, work)))
    if (wake.length) {
      try { root.policy?.afterCommit?.(wake) } catch { /* 已提交事件交给定时任务接管。 */ }
    }
    return result
  }
  const database: IdentityConfig['database'] = Object.create(root.orm, { transaction: { value: transaction } })
  return { database, current: () => current, transaction: true }
}

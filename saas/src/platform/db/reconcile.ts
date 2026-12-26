import { sql } from 'drizzle-orm'
import { enabled } from '../../product.ts'
import { catalog } from '../../modules/billing/domain/catalog.ts'
import { prepareCatalog } from '../../modules/billing/platform/db/catalog.ts'
import { emptyRecords } from '../model.ts'
import { access, readOnly, insert, Repo, UnitOfWork } from './repo.ts'
import type { RelationalDb } from './runtime.ts'
import { Selection } from './select.ts'

// 模块变更由部署步骤显式处理。预演、分批执行与继续执行共用同一份游标。
const cursorKey = 'module:affiliate:cursor'
type Cursor = { id: string; createdAt: number }
const missingReferrals = (hasTable = true) => sql`FROM users u
  WHERE EXISTS (SELECT 1 FROM workspaces w WHERE w.owner_user_id=u.id AND w.kind='personal')
    ${hasTable ? sql`AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.user_id=u.id)` : sql``}`

async function countMissing(repo: Repo, hasTable = true) {
  const [row] = await repo.rows(sql`SELECT COUNT(*) AS n ${missingReferrals(hasTable)}`)
  return Number(row.n)
}

function newReferral(userId: string, createdAt: number) {
  const code = crypto.randomUUID().replaceAll('-', '').toUpperCase().slice(0, 16)
  return { id: crypto.randomUUID(), userId, code, createdAt }
}

function insertReferrals(repo: Repo, rows: ReturnType<typeof newReferral>[]) {
  // 每行四个绑定参数。并发抢先补齐时，行数断言回滚整批，由事务层重新选取缺失用户。
  for (let i = 0; i < rows.length; i += 20) {
    const values = rows.slice(i, i + 20).map(r => sql`(${r.id}, ${r.userId}, ${r.code}, ${r.createdAt})`)
    repo.writes.push({
      query: sql`INSERT INTO referrals (id, user_id, code, created_at) VALUES ${sql.join(values, sql`, `)}
        ON CONFLICT DO NOTHING`, expected: values.length,
    })
  }
}

type ReconcileOptions = { batchSize?: number; dryRun?: boolean; drain?: boolean }

// CLI 预演直接读取历史库，此时新安装的模块可能尚未建表。
export async function previewModules(repo: Repo, tables?: string[]) {
  const result = { billingSeeded: false, referralsBackfilled: 0, remainingReferrals: 0, dryRun: true }
  if (tables && !tables.includes('users')) return result
  if (!(await repo.rows(sql`SELECT 1 FROM users LIMIT 1`)).length) return result
  if (enabled('billing')) result.billingSeeded = await prepareCatalog(repo, Date.now(), true, tables?.includes('plans'))
  if (enabled('affiliate')) result.remainingReferrals = await countMissing(repo, tables?.includes('referrals'))
  return result
}

async function reconcileBatch(db: RelationalDb, size: number, pending?: number) {
  return access(db, async repo => {
    if (!(await repo.rows(sql`SELECT 1 FROM workspaces LIMIT 1`)).length) return
    const now = Date.now()
    let billingSeeded = false
    if (enabled('billing') && pending === undefined) {
      billingSeeded = await prepareCatalog(repo, now)
      if (billingSeeded) {
        const unit = new UnitOfWork()
        const plans: object[] = []
        unit.append('plans', () => plans)
        catalog(emptyRecords().domain).forEach((plan, sortOrder) => plans.push({ ...plan, sortOrder }))
        await unit.flush(repo, {space: id => new Selection(repo, db).space(id)})
      }
    }
    let remainingReferrals = 0, referralsBackfilled = 0
    if (enabled('affiliate') && size > 0) {
      const [saved] = await repo.rows(sql`SELECT value_json FROM app_config WHERE key=${cursorKey}`)
      const after: Cursor | undefined = saved && JSON.parse(String(saved.value_json))
      const next = after ? sql`AND (u.created_at, u.id) > (${after.createdAt}, ${after.id})` : sql``
      const missing = await repo.rows(sql`SELECT u.id,u.created_at ${missingReferrals()} ${next}
        ORDER BY u.created_at, u.id LIMIT ${size}`)
      referralsBackfilled = missing.length
      // 连续处理时只在首批和到达末尾时核对总数，兼顾并发补码和较早注册的导入账户。
      const total = pending === undefined || missing.length < size || pending <= size ? await countMissing(repo) : pending
      remainingReferrals = Math.max(0, total - referralsBackfilled)
      insertReferrals(repo, missing.map(row => newReferral(String(row.id), now)))
      const last = missing.at(-1)
      if (last && missing.length === size && remainingReferrals > 0) {
        const value = JSON.stringify({ id: String(last.id), createdAt: Number(last.created_at) })
        repo.writes.push({ query: saved
          ? sql`UPDATE app_config SET value_json=${value}, updated_at=${now}
              WHERE key=${cursorKey} AND value_json=${saved.value_json}`
          : insert('appConfig', { key: cursorKey, value_json: value, updated_at: now }), expected: 1 })
      } else if (saved) {
        repo.writes.push({ query: sql`DELETE FROM app_config WHERE key=${cursorKey} AND value_json=${saved.value_json}`, expected: 1 })
      }
    }
    return { billingSeeded, referralsBackfilled, remainingReferrals }
  }, { global: true })
}

export async function reconcileModules(db: RelationalDb, options: ReconcileOptions = {}) {
  const { batchSize = 200, dryRun = false, drain = false } = options
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000)
    throw new RangeError('batchSize 必须是 1 到 1000 的整数')
  if (dryRun) return readOnly(db, repo => previewModules(repo), { global: true })
  const summary = { billingSeeded: false, referralsBackfilled: 0, remainingReferrals: 0 }
  if (!enabled('billing') && !enabled('affiliate')) return summary
  let pending: number | undefined
  do {
    const batch = await reconcileBatch(db, batchSize, pending)
    if (!batch) return summary
    summary.billingSeeded ||= batch.billingSeeded
    summary.referralsBackfilled += batch.referralsBackfilled
    summary.remainingReferrals = batch.remainingReferrals
    pending = batch.remainingReferrals
  } while (drain && summary.remainingReferrals)
  return summary
}

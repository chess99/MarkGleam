import { sql } from 'drizzle-orm'
import { insert, readOnly } from '../db/repo.ts'
import { write } from '../db/select.ts'
import { HttpError, type RelationalDb } from '../storage.ts'

const setting = sql`SELECT value_json FROM app_config WHERE key='adminEmail'`

// 轮换未完成时，旧实例不可继续按旧配置授予或行使权限。普通请求只读。
export async function checkOwner(db: RelationalDb) {
  if (!db.policy) return
  const [current] = await readOnly(db, repo => repo.rows(setting), {workspaces:[]})
  if (current && current.value_json !== JSON.stringify(db.policy.adminEmail ?? ''))
    throw new HttpError(503, '管理员配置尚未同步')
}

// 由部署操作或 Worker 定时任务调用。撤销旧身份与更新归属在同一事务中提交。
export async function syncOwner(db: RelationalDb, address: string) {
  const email = address.trim().toLowerCase()
  if (db.mode !== 'production' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw new Error('需要生产数据库和有效的管理员邮箱')
  const next = JSON.stringify(email)
  let previous = '', changed = false
  return write(db, async q => {
    const [current] = await q.repo.rows(setting)
    changed = current?.value_json !== next
    if (!changed) return
    previous = current ? JSON.parse(String(current.value_json)) : ''
    if (previous) {
      const [user] = await q.users(sql`WHERE email=${previous} AND provisioned_at IS NOT NULL`)
      if (user) {
        await q.security(user.id, true)
        q.s.approvals = await q.repo.list('approvals', sql`WHERE user_id=${user.id} AND status='pending'`)
      }
    }
    await q.users(sql`WHERE email=${email} AND provisioned_at IS NOT NULL`)
    const row = { key:'adminEmail', value_json:next, updated_at:q.now }
    q.repo.writes.push({query: current
      ? sql`UPDATE app_config SET value_json=${next},updated_at=${q.now}
          WHERE key='adminEmail' AND value_json=${current.value_json}`
      : insert('appConfig', row), expected:1})
  }, s => {
    if (!changed) return false
    const old = s.users.find(user => user.email === previous)
    if (old) {
      old.role = 'user'
      s.sessions = []
      s.codes = []
      const now = Date.now()
      for (const agent of s.agents) agent.revokedAt = now
      for (const request of s.approvals) {
        request.status = 'rejected'
        request.decidedAt = now
      }
      for (const role of s.roles) {
        role.memberIds = role.memberIds.filter(id => id !== old.id)
        role.revision++
        role.updatedAt = now
      }
    }
    const owner = s.users.find(user => user.email === email)
    if (owner?.verified && !s.disabled[owner.id]) owner.role = 'admin'
    return true
  }, {global:true})
}

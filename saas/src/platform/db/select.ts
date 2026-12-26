import { loadWallet } from '../../modules/billing/platform/db/wallet.ts'
import { aliveAt } from '../identity/session.ts'
import { safeFacts, validEvent } from '../notification-text.ts'
import { enabled } from '../../product.ts'
import { sql, type SQL } from 'drizzle-orm'
import { historySize, type User } from '../../domain/model.ts'
import type { HistoryKey } from '../../domain/queries.ts'
import { expire } from '../../modules/billing/domain/credits.ts'
import { operationOwners } from '../../contracts/modules.ts'
import { holdStores, moduleStores } from '../modules.ts'
import { HttpError } from '../storage.ts'
import { check, day, emptyRecords, type Input, type SelectedRecords } from '../model.ts'
import type { RelationalDb } from './runtime.ts'
import { historyRows, historySource } from './search.ts'
import { access, readOnly, UnitOfWork, columns, primaryKey, decodeRow, insert, Repo, table, type Scope, type Table } from './repo.ts'

type Group = SelectedRecords['roles'][number]
type Account = User & { passwordHash?: string; credentialId?: string; disabledAt?: number }
const activePrincipal=sql`(credential_version IS NULL OR EXISTS (SELECT 1 FROM service_accounts p WHERE p.id=agent_tokens.service_account_id AND p.sponsor_id=agent_tokens.user_id))`
type Identity = { session?: string; bearer?: string }
type Load = (q: Selection) => Promise<unknown>
const configKeys = ['signupSettings', 'affiliatePolicy', 'showcaseSettings'] as const
const newest = sql`ORDER BY created_at DESC, id DESC`
const text = (v: unknown) => typeof v === 'string' ? v.trim() : ''
const unique = <T extends { id: string }>(rows: T[]) => [...new Map(rows.map(r => [r.id, r])).values()]
const personal = (id: string) => sql`SELECT w.id,w.version FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id
  WHERE w.kind='personal' AND w.owner_user_id=${id} AND m.user_id=w.owner_user_id AND m.role='owner'`

// 一次操作的记录集。未选中的行不会进入变更集，附属记录由所属实体的主键限定。
export class Selection {
  s = emptyRecords()
  repo: Repo
  db: RelationalDb
  now = Date.now()
  provision?: string
  spaces = new Map<string, string>()
  constructor(repo: Repo, db: RelationalDb) { this.repo = repo; this.db = db }

  async space(id: string) {
    if (!this.spaces.has(id)) {
      const rows = await this.repo.rows(personal(id))
      check(rows.length === 1, '个人工作区不存在或归属异常', 409)
      this.repo.window?.observe(String(rows[0].id), Number(rows[0].version))
      this.spaces.set(id, String(rows[0].id))
    }
    return this.spaces.get(id)!
  }

  // 会话、订单、工单等入口直到查出记录才知道归属。必须在同一条查询捕获版本，
  // 否则可能用旧记录搭配新版本提交。随后读取的空集合、汇总和子表共享此窗口。
  async owned<T>(key: Table, tail: SQL, fields = sql`*`): Promise<T[]> {
    const byUser = key === 'users' || key === 'identitySessions' || key === 'verificationCodes'
    if (!byUser) {
      const fields = columns(key)
      check(primaryKey(key).length === 1 && primaryKey(key)[0] === 'id' &&
        fields.some(c => c.name === 'user_id') && fields.some(c => c.name === 'workspace_id' && c.notNull),
        '个人表必须包含 id 主键、user_id 和非空 workspace_id', 500)
    }
    const window = this.repo.window
    if (!window) return this.repo.list(key, tail, fields)
    const owner = sql.identifier(key === 'users' ? 'id' : 'user_id')
    const workspace = byUser ? sql`` : sql`, workspace_id AS __space`
    const match = byUser ? sql`` : sql`AND w.id=r.__space`
    // 归属列不依赖业务投影；调用方只选正文时也必须在同一读窗口核对工作区。
    const rows = await this.repo.rows(sql`SELECT r.*, w.id AS __space_id, w.version AS __space_version
      FROM (SELECT ${fields}, ${owner} AS __owner ${workspace} FROM ${table(key)} ${tail}) r
      LEFT JOIN workspaces w ON w.kind='personal' AND w.owner_user_id=r.__owner ${match}`)
    return rows.map(({ __space_id, __space_version, __owner, __space, ...row }) => {
      check(typeof __space_id === 'string' && typeof __space_version === 'number', '工作区归属异常', 409)
      window.observe(__space_id, __space_version)
      return decodeRow(row, key) as T
    })
  }

  async users(tail: SQL, password = false) {
    const fields = sql`id, email, name, avatar_id, verified, role, created_at, disabled_at${password ? sql`, (SELECT password FROM identity_accounts ia WHERE ia.user_id=users.id AND provider_id='credential') AS password_hash, (SELECT id FROM identity_accounts ia WHERE ia.user_id=users.id AND provider_id='credential') AS credential_id` : sql``}`
    const rows = await this.owned<Account>('users', tail, fields)
    const seen = new Set(this.s.users.map(u => u.id))
    for (const { passwordHash, credentialId, disabledAt, ...user } of rows) {
      if (credentialId) this.s.credentialIds[user.id] = credentialId
      if (passwordHash) this.s.passwords[user.id] = passwordHash
      if (disabledAt) this.s.disabled[user.id] = disabledAt
      if (!seen.has(user.id)) this.s.users.push(user)
    }
    return rows
  }

  async roles(condition: SQL, memberId?: string) {
    const roles = await this.repo.list<Group>('roles', sql`WHERE ${condition} ${newest}`)
    if (!roles.length) return
    const members = memberId ? roles.map(role => ({ userId: memberId, roleId: role.id })) : await this.repo.list<{ userId: string; roleId: string }>('userRoles',
      sql`WHERE role_id IN (SELECT id FROM roles WHERE ${condition})`)
    const groups = new Map(roles.map(role => [role.id, role]))
    for (const role of roles) {
      role.updatedAt ??= role.createdAt
      role.memberIds = []
    }
    for (const { roleId, userId } of members) groups.get(roleId)?.memberIds.push(userId)
    this.s.roles = unique([...this.s.roles, ...roles])
  }

  // 邮箱认领先由认证服务核验，再在业务事务内撤销旧凭据。两步之间不接受原身份。
  async principal(id: string, password = false) {
    const ready = sql`id=${id} AND provisioned_at IS NOT NULL AND (NOT verified OR verified_at IS NOT NULL)`
    const [user] = await this.users(sql`WHERE ${ready}`, password)
    if (user) this.repo.window?.guard(sql`EXISTS (SELECT 1 FROM users WHERE ${ready})`)
    return user
  }

  async identity({ bearer, session }: Identity, password = false) {
    const s = this.s
    if (bearer && enabled('agents')) s.agents = await this.owned('agentTokens', sql`WHERE digest=${bearer} AND ${activePrincipal}`)
    if (!bearer && session) s.sessions = await this.owned('identitySessions', sql`WHERE id=${session} AND expires_at>${aliveAt(this.repo.pg,this.now)}`,sql`id AS digest,user_id,expires_at`)
    if (session && s.sessions[0]) this.repo.window?.guard(sql`EXISTS(SELECT 1 FROM identity_sessions WHERE id=${session} AND user_id=${s.sessions[0].userId} AND expires_at>${this.now})`)
    const id = s.agents[0]?.userId ?? s.sessions[0]?.userId
    if (id) {
      if (!await this.principal(id, password)) return
      if (s.users[0]?.role === 'user') await this.roles(sql`id IN (SELECT role_id FROM user_roles WHERE user_id=${id})`, id)
    }
    return id
  }

  async credentials(id?: string) {
    const rows = await this.repo.list<{ id: string; iv: string; box: string }>('credentials', id ? sql`WHERE id=${id}` : sql``)
    if (rows.length) this.s.credentials = Object.fromEntries(rows.map(({ id, iv, box }) => [id, { iv, box }]))
  }

  async receipt(key: string) {
    this.s.receipts = await this.repo.list('idempotencyReceipts', sql`WHERE key=${key}`)
    if (this.s.receipts[0]?.expiresAt <= this.now) {
      this.s.receipts = []
      this.repo.writes.push({ query: sql`DELETE FROM idempotency_receipts WHERE key=${key} AND expires_at<=${this.now}`, expected: 1 })
    }
    return this.s.receipts.length > 0
  }

  async config(key: typeof configKeys[number]) {
    const [row] = await this.repo.rows(sql`SELECT value_json FROM app_config WHERE key=${key}`)
    this.repo.window?.guard(sql`(SELECT value_json FROM app_config WHERE key=${key}) IS ${row?.value_json ?? null}`)
    if (row) this.s.domain[key] = JSON.parse(String(row.value_json))
  }

  async account(email: string, signup = false, login = false, ref?: unknown) {
    if (signup && this.repo.pg && !(await this.repo.rows(sql`SELECT 1 FROM users WHERE email=${email} AND provisioned_at IS NOT NULL`)).length)
      await this.repo.rows(sql`SELECT id FROM tenon_meta WHERE id=1 FOR UPDATE`)
    const [user] = await this.users(sql`WHERE email=${email} AND provisioned_at IS NOT NULL`, true)
    if (login && user) this.s.sessions = await this.repo.list('identitySessions',
      sql`WHERE user_id=${user.id} ORDER BY created_at DESC, id DESC`,sql`id AS digest,user_id,expires_at`)
    if (signup && !user) {
      // 已有账户登录只涉及本人。新建时锁定首位管理员判定，并覆盖查邮箱到读全局版本之间的插入。
      await this.repo.window?.global()
      this.repo.window?.guard(sql`NOT EXISTS (SELECT 1 FROM users WHERE email=${email} AND provisioned_at IS NOT NULL)`)
      await this.owner()
      for (const module of moduleStores) if (enabled(module.name)) await module.prepareSignup?.(this, ref)
    }
  }
  async owner() {
    this.s.ownerId = (await this.repo.rows(sql`SELECT id FROM users WHERE provisioned_at IS NOT NULL ORDER BY created_at, id LIMIT 1`))[0]?.id as string | undefined
  }
  async security(id: string, roles = false) {
    this.s.sessions = [...this.s.sessions.filter(v => v.userId !== id),
      ...await this.repo.list<SelectedRecords['sessions'][number]>('identitySessions', sql`WHERE user_id=${id}`,sql`id AS digest,user_id,expires_at`)]
    this.s.codes = await this.repo.list('verificationCodes', sql`WHERE user_id=${id}`)
    this.s.agents = await this.repo.list('agentTokens', sql`WHERE user_id=${id} AND revoked_at IS NULL`)
    if (roles) await this.roles(sql`id IN (SELECT role_id FROM user_roles WHERE user_id=${id})`)
  }

  async roleChange(name: string, input: Input) {
    const roleId = text(input.id)
    const target = text(input.userId)
    const affected = name === 'role.assign' ? sql`SELECT id FROM users WHERE id=${target}` :
      sql`SELECT user_id FROM user_roles WHERE role_id=${roleId}`
    if (this.repo.window) {
      const spaces = await this.repo.rows(sql`SELECT id,version FROM workspaces WHERE kind='personal' AND owner_user_id IN (${affected})`)
      for (const space of spaces) this.repo.window.observe(String(space.id), Number(space.version))
    }
    await this.roles(sql`id=${roleId} OR lower(name)=${text(input.name).toLowerCase()} OR
      id IN (SELECT role_id FROM user_roles WHERE user_id IN (${affected}))`)
    if (target) await this.users(sql`WHERE id=${target}`)
    this.s.agents = await this.repo.list('agentTokens', sql`WHERE user_id IN (${affected})`)
    this.s.approvals = await this.repo.list('approvals', sql`WHERE status='pending' AND
      agent_id IN (SELECT id FROM agent_tokens WHERE user_id IN (${affected}))`)
  }

  async action(id: string, name: string, input: Input) {
    const s = this.s, d = s.domain, repo = this.repo
    const item = text(input.id)
    // 审批会递归加载原操作，只有确实涉及全局写入时才扩展作用域。
    if (name.startsWith('role.') || name === 'user.update' || name === 'delivery.retry') await repo.window?.global()
    if (name.startsWith('role.')) return this.roleChange(name, input)
    const owner = operationOwners.get(name)
    if (owner) {
      const module = moduleStores.find(feature => feature.name === owner)
      check(module, '该模块未安装', 404)
      return module.prepare?.(this, name, input, id)
    }
    switch (name) {
      case 'workspace.read': return this.view(id, false)
      case 'admin.read': return this.view(undefined, true)
      case 'account.password': return this.security(id)
      case 'user.update':
        await this.users(sql`WHERE id=${item}`)
        await this.owner()
        return this.security(item, true)
      case 'delivery.retry': {
        try {
          s.deliveries = await repo.list('outboxDeliveries', sql`WHERE id=${item}`)
        } catch (error) {
          if (error instanceof SyntaxError) throw new HttpError(409, '通知事件格式或版本无效')
          throw error
        }
        const [job] = s.deliveries
        if (job) check(validEvent(job.payload, job.operation), '通知事件格式或版本无效', 409)
        break
      }
      case 'notification.read':
        d.outbox = await repo.list('inboxMessages', sql`WHERE user_id=${id} AND NOT "read"`)
        break
    }
  }

  async overview(offset: number) {
    const repo = this.repo
    const start = (Math.floor((this.now - offset) / day) - 6) * day + offset
    const metrics = [
      sql`(SELECT COUNT(*) FROM users) AS registered`,
      ...moduleStores.flatMap(module => enabled(module.name) ? module.summary ?? [] : []),
      sql`(SELECT COUNT(*) FROM outbox_deliveries WHERE status='failed') AS deliveries`,
    ]
    const [counts] = await repo.rows(sql`SELECT ${sql.join(metrics, sql`, `)}`)
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = new Date(start + i * day - offset)
      return { date: (date.getUTCMonth() + 1) + '/' + date.getUTCDate(), accounts: 0, orders: 0 }
    })
    const series: ('accounts' | 'orders')[] = ['accounts']
    if (enabled('billing')) series.push('orders')
    for (const key of series) {
      const table = sql.identifier(key === 'accounts' ? 'users' : 'orders')
      const rows = await repo.rows(sql`SELECT (created_at - CAST(${start} AS BIGINT)) / 86400000 AS bucket,
        COUNT(*) AS n FROM ${table} WHERE created_at>=${start} AND created_at<${start + 7 * day} GROUP BY 1`)
      for (const row of rows) days[Number(row.bucket)][key] = Number(row.n)
    }
    this.s.domain.summary = {
      funnel: { registered: Number(counts.registered ?? 0), generated: Number(counts.generated ?? 0),
        checkout: Number(counts.checkout ?? 0), paid: Number(counts.paid ?? 0) },
      overview: { days, tickets: Number(counts.tickets ?? 0), approvals: Number(counts.approvals ?? 0),
        submissions: Number(counts.submissions ?? 0), withdrawals: Number(counts.withdrawals ?? 0), deliveries: Number(counts.deliveries ?? 0) },
    }
  }

  async publicView(route: string) {
    await this.repo.window?.global(false)
    for (const module of moduleStores) {
      if (enabled(module.name)) await module.page?.(this, {route, publicOnly:true, admin:false, summaryOnly:false})
    }
  }

  async view(id: string | undefined, admin: boolean, platform = false, offset = 0, route?: string, section = '') {
    const s = this.s, d = s.domain, repo = this.repo
    const needs = (...paths: string[]) => route === undefined || paths.includes(route)
    const overview = admin && (!section || section === 'overview')
    await repo.window?.global(overview)
    for (const module of moduleStores) {
      if (enabled(module.name)) await module.page?.(this, {route, publicOnly:false, admin, summaryOnly:admin && !id})
    }
    if (admin) {
      if (overview) await this.overview(offset)
      if (!id) return
    }
    if (!id) return
    const workspace = await this.space(id)
    const first = <K extends HistoryKey>(key: K) =>
      historyRows(repo, key, historySource(key, workspace, this.now), historySize + 1, 0, true)
    for (const module of moduleStores) {
      if (enabled(module.name)) await module.workspace?.(this, {id, workspace, needs, platform, first})
    }
    if (needs('/settings/inbox')) {
      d.outbox = await first('notifications')
      d.timeline = await first('timeline')
    } else d.outbox = await repo.list('inboxMessages', sql`WHERE user_id=${id} AND NOT "read" LIMIT 1`, sql`id, user_id, "read", created_at`)
  }
}

// 每个模块明确登记可变集合和追加流。未加载的数据永远不参与删除判断。
function bind(q: Selection, spaces: object[] = [], members: object[] = []) {
  const { s, now } = q
  const unit = new UnitOfWork()
  unit.save('users', () => s.users.map(user => ({ ...user, disabledAt: s.disabled[user.id] })))
  unit.append('workspaces', () => spaces)
  unit.append('workspaceMembers', () => members)
  unit.save('identityAccounts', () => Object.entries(s.credentialIds).map(([userId,id]) => ({id, password:s.passwords[userId]})))
  unit.save('identitySessions', () => s.sessions.map(item => ({id:item.digest,userId:item.userId,expiresAt:item.expiresAt})), 'replace')
  unit.save('verificationCodes', () => s.codes.map(item => ({createdAt:now, ...item})), 'replace')
  unit.save('roles', () => s.roles, 'replace')
  unit.save('userRoles', () => s.roles.flatMap(role => role.memberIds.map(userId => ({roleId:role.id,userId}))), 'replace')
  unit.append('idempotencyReceipts', () => s.receipts)
  unit.save('credentials', () => Object.entries(s.credentials ?? {}).map(([id,value]) => ({id,...value,updatedAt:now})), 'replace')
  unit.save('appConfig', () => configKeys.flatMap(key =>
    s.domain[key] ? [{key,value:s.domain[key],updatedAt:now}] : []))
  for (const module of moduleStores) module.bind?.(s, unit, now)
  unit.append('timelineEvents', () => s.domain.timeline)
  unit.save('inboxMessages', () => s.domain.outbox)
  unit.append('signupOrigins', () => s.signupOrigin ? [s.signupOrigin] : [])
  unit.append('auditLogs', () => s.audit)
  unit.save('outboxDeliveries', () => s.deliveries)
  return unit
}

export function read(db: RelationalDb, load: Load, scope?: Scope) {
  return readOnly(db, async repo => {
    const q = new Selection(repo, db)
    await load(q)
    return q.s
  }, scope)
}

export async function write<T>(db: RelationalDb, load: Load, change: (records: SelectedRecords) => T, scope?: Scope) {
  const { result, wake } = await access(db, async repo => {
    const q = new Selection(repo, db)
    await load(q)
    const { s, now } = q
    const spaces: object[] = [], members: object[] = []
    const unit = bind(q, spaces, members)
    const users = new Set(s.users.map(u => u.id))
    const failed = new Set(s.deliveries.filter(d => d.status === 'failed').map(d => d.id))
    const result = change(s)
    const wake = s.deliveries.filter(d => failed.has(d.id) && d.status === 'pending').map(d => d.id)
    for (const user of s.users) {
      if (users.has(user.id)) continue
      if (q.provision === user.id) {
        repo.writes.push({ query: sql`UPDATE users SET role=${user.role},name=${user.name},updated_at=${now},
          provisioned_at=${now},verified_at=${user.verified ? now : null}
          WHERE id=${user.id} AND email=${user.email} AND provisioned_at IS NULL AND disabled_at IS NULL`, expected: 1 })
      }
      const id = crypto.randomUUID()
      q.spaces.set(user.id, id)
      spaces.push({ id, name: user.name, kind: 'personal', ownerUserId: user.id, createdAt: user.createdAt })
      members.push({ workspaceId: id, userId: user.id, role: 'owner' })
      if (!s.ownerId && spaces.length === 1) {
        if (db.policy && q.provision && !(await repo.rows(sql`SELECT 1 FROM app_config WHERE key='adminEmail'`)).length) {
          repo.writes.push({query: insert('appConfig', { key:'adminEmail', value_json:JSON.stringify(db.policy.adminEmail ?? ''), updated_at:now }), expected:1})
        }
        for (const module of moduleStores) if (enabled(module.name)) await module.firstAccount?.(q)
      }
    }
    for (const { eventType, userId, aggregateId, occurredAt, facts } of s.domain.events.splice(0)) {
      if (db.policy?.language && (eventType==='auth.register' || eventType==='ticket.open')) {
        const k='contact-locale:'+userId
        repo.writes.push({query:sql`INSERT INTO app_config(key,value_json,updated_at) VALUES(${k},${JSON.stringify(db.policy.language)},${now})
          ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`,expected:1})
      }
      if (!db.policy?.channels.length) continue
      const payload = { eventId: crypto.randomUUID(), eventType, workspaceId: await q.space(userId),
        aggregateId, occurredAt, version: 1 as const }
      for (const channel of db.policy.channels) {
        if (channel==='ticket-email') {
          if (eventType!=='ticket.reply' || facts?.actorRole!=='support' || !facts.actorId || facts.actorId===userId) continue
          const [recipient]=await repo.rows(sql`SELECT 1 FROM users WHERE id=${userId} AND verified=${true} AND disabled_at IS NULL`)
          if(!recipient) continue
        }
        const id = crypto.randomUUID()
        wake.push(id)
        s.deliveries.push({
          id, operation: eventType, payload: channel === 'webhook' || !facts ? payload : { ...payload, facts: safeFacts(facts) }, channel, attempts: 0, status: 'pending', createdAt: now, nextAt: now,
        })
      }
    }
    for (const module of moduleStores) await module.persist?.(q)
    await unit.flush(repo, {space: id => q.space(id), provision: q.provision, seeding: spaces.length > 0})
    return { result, wake }
  }, scope)
  // Transaction retries can discard candidate event IDs. Only the committed attempt may wake a claimant.
  if (wake.length) {
    try { db.policy?.afterCommit?.(wake) } catch { /* Request lifetime ended; cron will pick up pending rows. */ }
  }
  return result
}

// 定时任务按工作区释放超时预占。发现与处理之间任务可能已完成，事务内重新筛选。
export async function maintain(db: RelationalDb) {
  const now = Date.now()
  await db.prune(now)
  const due = await access(db, async repo => {
    for (const [table, key, condition] of [
      ['identity_sessions', 'id', sql`expires_at<=${aliveAt(repo.pg, now)}`],
      ['identity_verifications', 'id', sql`expires_at<=${aliveAt(repo.pg, now)}`],
      ['identity_challenges', 'id', sql`expires_at<=${now}`],
      ['credentials', 'id', sql`id IN ('pending:email','pending:r2') AND updated_at<=${now-600000}`],
      ['verification_codes', 'digest', sql`expires_at<=${now}`],
      ['idempotency_receipts', 'key', sql`expires_at<=${now}`],
      ['outbox_deliveries', 'id', sql`id IN (SELECT id FROM outbox_deliveries WHERE status='sent' ${newest} LIMIT 100 OFFSET 100)`],
    ] as const) {
      const column = sql.identifier(key), source = sql.identifier(table)
      const range = sql`SELECT ${column} FROM ${source} WHERE ${condition} ORDER BY ${column} LIMIT 100`
      const expected = (await repo.rows(range)).length
      if (expected && repo.window && (table === 'identity_sessions' || table === 'verification_codes')) {
        const affected = await repo.rows(sql`SELECT id,version FROM workspaces WHERE kind='personal' AND owner_user_id IN
          (SELECT user_id FROM ${source} WHERE ${column} IN (${range}))`)
        for (const row of affected) repo.window.observe(String(row.id), Number(row.version))
      }
      if (expected) repo.writes.push({ query: sql`DELETE FROM ${source} WHERE ${column} IN (${range})`, expected })
    }
    const users = new Set<string>()
    if (db.mode !== 'sandbox') {
      for (const provider of holdStores()) for (const id of await provider.due(repo, now)) users.add(id)
    }
    return [...users]
  }, { global: true })
  for (const id of due) {
    await write(db, q => loadWallet(q, id), s => {
      const at = Date.now()
      expire(s.domain, at)
      for (const provider of holdStores()) provider.release(s.domain, at)
    }, { workspaces: [] })
  }
}

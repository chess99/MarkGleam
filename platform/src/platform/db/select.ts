import { aliveAt } from '../identity/session.ts'
import { safeFacts } from '../notification-text.ts'
import { enabled, product } from '../../product.ts'
import { sql, type SQL } from 'drizzle-orm'
import type { Target } from '../../providers/types.ts' // @only billing
import { dispatchTimeout, taskTimeout } from '../../domain/model.ts' // @only ai
import { historySize, type DomainState, type Order, type Plan, type Task, type User } from '../../domain/model.ts'
import type { HistoryKey } from '../../domain/queries.ts'
import { expire, settle } from '../../domain/credits.ts' // @only ai
import { catalog } from '../../domain/catalog.ts' // @only billing
import { check, day, emptyRecords, type Input, type SelectedRecords } from '../model.ts'
import type { RelationalDb } from './runtime.ts'
import { conversationRows } from './search.ts' // @only ai
import { historyRows, historySource, roleFields } from './search.ts'
import { access, Changes, columns, decode, insert, Repo, table, type Scope, type Table } from './repo.ts'

import { eligibleReferral } from '../acquisition.ts' // @only affiliate

type Group = SelectedRecords['roles'][number]
type Account = User & { passwordHash?: string; credentialId?: string; disabledAt?: number }
const activePrincipal=sql`(credential_version IS NULL OR EXISTS (SELECT 1 FROM service_accounts p WHERE p.id=agent_tokens.service_account_id AND p.sponsor_id=agent_tokens.user_id))` // @only agents
type Identity = { session?: string; bearer?: string }
type Load = (q: Selection) => Promise<unknown>
const newest = sql`ORDER BY created_at DESC, id DESC`
const text = (v: unknown) => typeof v === 'string' ? v.trim() : ''
const unique = <T extends { id: string }>(rows: T[]) => [...new Map(rows.map(r => [r.id, r])).values()]
// @module ai
const overdue = (now: number) => sql`status='pending' AND COALESCE(dispatched_at, created_at) <
  CASE WHEN dispatched_at IS NOT NULL AND COALESCE(prediction_id, '') = ''
    THEN CAST(${now - dispatchTimeout} AS BIGINT) ELSE CAST(${now - taskTimeout} AS BIGINT) END`
// @end
const personal = (id: string) => sql`SELECT w.id,w.version FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id
  WHERE w.kind='personal' AND w.owner_user_id=${id} AND m.user_id=w.owner_user_id AND m.role='owner'`

// 一次操作的记录集。未选中的行不会进入变更集，附属记录由所属实体的主键限定。
export class Selection {
  s = emptyRecords()
  repo: Repo
  db: RelationalDb
  now = Date.now()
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
  async owned<T>(key: Extract<Table, 'users' | 'identitySessions' | 'verificationCodes' | 'agentTokens' | 'orders' |
    'affiliatePartners' | // @only affiliate
    'subscriptions' | 'approvals' | 'withdrawals' | 'submissions' | 'tickets'>, tail: SQL, fields = sql`*`): Promise<T[]> {
    const window = this.repo.window
    if (!window) return this.repo.list(key, tail, fields)
    const owner = key === 'users' ? sql`r.id` : sql`r.user_id`
    const byUser = key === 'users' || key === 'identitySessions' || key === 'verificationCodes'
    const match = byUser ? sql`w.owner_user_id=${owner} AND w.kind='personal'` : sql`w.id=r.workspace_id`
    const rows = await this.repo.rows(sql`SELECT r.*, w.id AS space_id, w.version AS space_version
      FROM (SELECT ${fields} FROM ${table(key)} ${tail}) r LEFT JOIN workspaces w ON ${match}`)
    return rows.map(({ space_id, space_version, ...row }) => {
      check(typeof space_id === 'string' && typeof space_version === 'number', '工作区归属异常', 409)
      window.observe(space_id, space_version)
      return decode(row) as T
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

  async identity({ bearer, session }: Identity, password = false) {
    const s = this.s
    if (bearer) s.agents = await this.owned('agentTokens', sql`WHERE digest=${bearer} AND ${activePrincipal}`) // @only agents
    if (!bearer && session) s.sessions = await this.owned('identitySessions', sql`WHERE id=${session} AND expires_at>${aliveAt(this.repo.pg,this.now)}`,sql`id AS digest,user_id,expires_at`)
    if (session && s.sessions[0]) this.repo.window?.guard(sql`EXISTS(SELECT 1 FROM identity_sessions WHERE id=${session} AND user_id=${s.sessions[0].userId} AND expires_at>${this.now})`)
    const id = s.agents[0]?.userId ?? s.sessions[0]?.userId
    if (id) {
      await this.users(sql`WHERE id=${id}`, password)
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

  async config(key: 'settings' | 'policy') {
    const [row] = await this.repo.rows(sql`SELECT value_json FROM app_config WHERE key=${key}`)
    this.repo.window?.guard(sql`(SELECT value_json FROM app_config WHERE key=${key}) IS ${row?.value_json ?? null}`)
    if (row) this.s.domain[key] = JSON.parse(String(row.value_json))
  }

  // @module billing
  async accessRights(workspace: string) {
    const d = this.s.domain, mine = sql`WHERE workspace_id=${workspace}`
    if (product.lifetime) {
      // 权益不依赖历史列表分页、商品是否下架或其他订单的退款时间。
      const [order] = await this.repo.list<Order>('orders', sql`${mine} AND plan_id=${product.lifetime.id}
        ORDER BY CASE status WHEN 'paid' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, created_at DESC, id DESC LIMIT 1`)
      d.lifetimeOrder = order
    }
    d.trials = await this.repo.list('trialInvitations', sql`${mine} AND status='active' AND expires_at>${this.now} ${newest} LIMIT 1`)
    d.memberships = await this.repo.list('memberships', sql`${mine} AND (starts_at IS NULL OR expires_at>starts_at) ORDER BY expires_at DESC, created_at DESC, id DESC LIMIT 1`)
  }

  async catalogPreview() {
    await this.catalogPage(await this.repo.list('plans', sql`ORDER BY sort_order, id`,
      sql`id,name,price,cny_price,credits,"interval",enabled`), true)
  }

  async catalogPage(items: Plan[], preview: boolean) {
    const d = this.s.domain
    d.catalog = items
    if (items.length || !preview) return
    const [row] = await this.repo.rows(sql`SELECT 1 FROM app_config WHERE key=${seedKey}`)
    this.repo.window?.guard(sql`EXISTS(SELECT 1 FROM app_config WHERE key=${seedKey}) = ${Number(!!row)}`)
    if (!row) delete d.catalog
  }

  async plan(id: string) {
    const rows = await this.repo.rows(sql`SELECT * FROM plans WHERE id=${id}`)
    this.s.domain.catalog = rows.map(row => decode(row) as Plan)
    // 校验实际报价，包括停卖、币种和权益。不能只依赖读阶段的审批快照。
    const [row] = rows
    this.repo.window?.guard(row
      ? sql`EXISTS (SELECT 1 FROM plans WHERE ${sql.join(Object.entries(row).map(([k, v]) => sql`${sql.identifier(k)} IS ${v}`), sql` AND `)})`
      : sql`NOT EXISTS (SELECT 1 FROM plans WHERE id=${id})`)
  }
  // @end

  async account(email: string, signup = false, login = false, ref?: unknown) {
    const [user] = await this.users(sql`WHERE email=${email}`, true)
    if (login && user) this.s.sessions = await this.repo.list('identitySessions',
      sql`WHERE user_id=${user.id} ORDER BY created_at DESC, id DESC`,sql`id AS digest,user_id,expires_at`)
    if (signup && !user) {
      // 已有账户登录只涉及本人。新建时锁定首位管理员判定，并覆盖查邮箱到读全局版本之间的插入。
      await this.repo.window?.global()
      this.repo.window?.guard(sql`NOT EXISTS (SELECT 1 FROM users WHERE email=${email})`)
      await this.owner()
      await this.config('settings') // @only billing
      // @module affiliate
      const code = text(ref).toUpperCase()
      if (code) {
        const eligible=eligibleReferral(code)
        const [row]=await this.repo.rows(eligible)
        this.repo.window?.guard(sql`EXISTS(${eligible}) = ${row ? 1 : 0}`)
        if (row) {
          await this.space(String(row.user_id))
          if (code.startsWith('CH-')) this.s.domain.channels = await this.repo.list('affiliateChannels', sql`WHERE id=${code} AND status='active'`)
          else this.s.domain.referrals = await this.repo.list('referrals', sql`WHERE code=${code}`)
        }
      }
      // @end
    }
  }
  async owner() {
    this.s.ownerId = (await this.repo.rows(sql`SELECT id FROM users ORDER BY created_at, id LIMIT 1`))[0]?.id as string | undefined
  }
  async security(id: string, roles = false) {
    this.s.sessions = [...this.s.sessions.filter(v => v.userId !== id),
      ...await this.repo.list<SelectedRecords['sessions'][number]>('identitySessions', sql`WHERE user_id=${id}`,sql`id AS digest,user_id,expires_at`)]
    this.s.codes = await this.repo.list('verificationCodes', sql`WHERE user_id=${id}`)
    this.s.agents = await this.repo.list('agentTokens', sql`WHERE user_id=${id} AND revoked_at IS NULL`) // @only agents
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
    // @module agents
    this.s.agents = await this.repo.list('agentTokens', sql`WHERE user_id IN (${affected})`)
    this.s.approvals = await this.repo.list('approvals', sql`WHERE status='pending' AND
      agent_id IN (SELECT id FROM agent_tokens WHERE user_id IN (${affected}))`)
    // @end
  }

  // @module ai
  async taskRows(where: SQL, holds: boolean) {
    const rows = await this.repo.list<Task>('tasks', sql`WHERE ${where} ${newest}`)
    const links = holds && rows.length ? await this.repo.list<Task['holds'][number] & { taskId: string }>(
      'taskHolds', sql`WHERE task_id IN (SELECT id FROM tasks WHERE ${where})`) : []
    const tasks = new Map(rows.map(t => [t.id, t]))
    for (const task of rows) task.holds = []
    for (const { taskId, ...hold } of links) tasks.get(taskId)?.holds.push(hold)
    this.s.domain.tasks = rows
  }
  // @end

  // @module billing
  async wallet(id: string, options: { task?: string; chat?: string; deleteChat?: boolean; order?: string; batch?: string } = {}) {
    const w = await this.space(id)
    const d = this.s.domain
    let held = sql``
    // @module ai
    const conditions = this.db.mode === 'production' ? [overdue(this.now)] : []
    if (options.task) conditions.push(sql`id=${options.task} OR id IN (SELECT id FROM tasks WHERE workspace_id=${w}
      AND status='succeeded' AND conversation_id IN (SELECT conversation_id FROM tasks WHERE id=${options.task}
        AND workspace_id=${w}) ${newest} LIMIT 12)`)
    // 续写只需确认归属和在途轮次。删除时才加载完整对话及其预占明细。
    if (options.chat) {
      const chat = sql`workspace_id=${w} AND user_id=${id} AND conversation_id=${options.chat}`
      conditions.push(options.deleteChat ? chat : sql`(${chat} AND status='pending') OR
        id=(SELECT id FROM tasks WHERE ${chat} ${newest} LIMIT 1)`)
    }
    if (options.order) conditions.push(sql`status='pending' AND id IN (SELECT task_id FROM task_holds
      WHERE batch_id IN (SELECT id FROM credit_batches WHERE order_id=${options.order}))`)
    const where = sql`workspace_id=${w} AND (${sql.join(conditions, sql` OR `)})`
    if (conditions.length) await this.taskRows(where, true)
    held = d.tasks.length ? sql`OR id IN (SELECT batch_id FROM task_holds WHERE task_id IN
      (SELECT id FROM tasks WHERE ${where} AND status='pending'))` : sql``
    // @end
    const order = options.order ? sql`OR order_id=${options.order}` : sql``
    d.batches = await this.repo.list('creditBatches', sql`WHERE workspace_id=${w} AND (remaining>0 ${held} ${order} ${options.batch ? sql`OR id=${options.batch}` : sql``})
      ORDER BY expires_at ASC NULLS LAST, created_at ASC, id ASC`)
    const [sum] = await this.repo.rows(sql`SELECT COALESCE(SUM(amount),0) AS balance FROM credit_ledger WHERE workspace_id=${w}`)
    d.openingBalance = Number(sum.balance)
  }
  // @end

  // @module affiliate
  async commissions(id: string) {
    const w = await this.space(id)
    const d = this.s.domain
    const orders = await this.repo.list<DomainState['orders'][number]>('orders',
      sql`WHERE status='paid' AND ${this.repo.json('commission_json', 'userId')}=${id}`)
    d.orders = unique([...d.orders, ...orders])
    d.withdrawals = await this.repo.list('withdrawals', sql`WHERE workspace_id=${w} AND status IN ('pending','paid') ${newest}`)
    await this.config('policy')
  }
  // @end

  // @module billing
  async settlement(condition: SQL, invoice?: { invoiceId?: string; stripeId?: string }) {
    const d = this.s.domain
    // PostgreSQL 先锁定收款行，避免并发入账先插入批次再升级订单外键锁。
    d.orders = await this.owned('orders', sql`WHERE ${condition} ${this.repo.pg ? sql`FOR UPDATE` : sql``}`)
    const row = d.orders[0]
    if (!row) return
    const id = row.userId, w = await this.space(id)
    if (row.credits) await this.wallet(id, row.status === 'paid' && !invoice?.invoiceId ? { order: row.id } : {})
    if (row.interval !== 'once') {
      d.subscriptions = await this.repo.list('subscriptions', sql`WHERE workspace_id=${w} AND
        (id=${row.subscriptionId ?? null} OR stripe_id=${invoice?.stripeId ?? null} OR id IN
          (SELECT id FROM subscriptions WHERE workspace_id=${w} ${newest} LIMIT 1)) ${newest}`)
      if (row.subscriptionId || invoice?.invoiceId) {
        const others = await this.repo.list<DomainState['orders'][number]>('orders',
          sql`WHERE workspace_id=${w} AND (subscription_id=${row.subscriptionId ?? null} OR invoice_id=${invoice?.invoiceId ?? null})`)
        d.orders = unique([...d.orders, ...others])
      }
    }
    if (enabled('showcase') && row.planId === 'submission') d.submissions = await this.repo.list('submissions', sql`WHERE order_id=${row.id}`) // @only showcase
    // @module affiliate
    if (!enabled('affiliate')) return
    if (row.status === 'pending' || invoice?.invoiceId) {
      d.referrals = await this.repo.list('referrals', sql`WHERE user_id=${id}`)
      if (d.referrals[0]?.invitedBy) {
        // 同时锁定推广人的账户：付款、退款和线下打款不可基于不一致的余额。
        await this.space(d.referrals[0].invitedBy)
        d.sources = await this.repo.list('affiliateSources', sql`WHERE user_id=${id}`)
        await this.config('policy')
        const [count] = await this.repo.rows(sql`SELECT COUNT(*) AS n FROM orders WHERE workspace_id=${w}
          AND currency='USD' AND paid_at IS NOT NULL`)
        d.paidCount = Number(count.n)
      }
    } else if (row.commission) await this.commissions(row.commission.userId)
    // @end
  }

  async provider(id: string | undefined, target: Target) {
    const d = this.s.domain
    if ('taskId' in target) return this.wallet(id!, { task: text(target.taskId) }) // @only ai
    if ('orderId' in target) {
      if (target.settlement) return this.settlement(sql`id=${text(target.orderId)}`, target)
      d.orders = await this.repo.list('orders', sql`WHERE id=${text(target.orderId)} AND user_id=${id}`)
    } else if ('reference' in target) await this.settlement(sql`reference=${target.reference}`)
    else if ('checkoutKey' in target) await this.settlement(sql`${this.repo.json('checkout_json', 'key')}=${target.checkoutKey}`)
    else if ('sessionId' in target) {
      const match = sql`WHERE ${this.repo.json('checkout_json', 'sessionId')}=${target.sessionId}`
      d.orders = await this.owned('orders', match)
      // 过期回调可能没有对应订单，仅写系统审计。提交时再次确认仍未绑定。
      if (!d.orders.length && this.repo.window) {
        await this.repo.window.global()
        this.repo.window.guard(sql`NOT EXISTS (SELECT 1 FROM orders ${match})`)
      }
    } else if ('stripeId' in target) d.subscriptions = await this.owned('subscriptions', sql`WHERE stripe_id=${target.stripeId}`)
    else d.subscriptions = await this.repo.list('subscriptions', sql`WHERE user_id=${id} ${newest} LIMIT 1`)
  }
  // @end

  async action(id: string, name: string, input: Input) {
    const s = this.s, d = s.domain, repo = this.repo
    const item = text(input.id), user = text(input.userId)
    // 审批会递归加载原操作，只有确实涉及全局写入时才扩展作用域。
    if (name.startsWith('role.') || [
      'user.update', 'delivery.retry',
      'billing.plan', 'billing.settings', 'redeem.create', 'redeem.campaignState', 'redeem.codeState', // @only billing
      'affiliate.configure', // @only affiliate
      'post.publish', 'post.remove', // @only content
    ].includes(name)) await repo.window?.global()
    if (name.startsWith('role.')) return this.roleChange(name, input)
    // @module ai
    if (['ai.create', 'ai.finish', 'ai.deleteWork', 'ai.chat', 'ai.deleteChat'].includes(name))
      return this.wallet(id, { task: text(input.taskId), chat: item, deleteChat: name === 'ai.deleteChat' })
    // @end
    // @module billing
    if (['billing.promoCreate','billing.promoState','billing.promoQuote'].includes(name) || (name === 'billing.checkout' && input.promoCode)) {
      const code=text(input.promoCode ?? input.code).trim().toUpperCase()
      const old=await repo.rows(sql`SELECT * FROM promotions WHERE id=${code} ${repo.pg && name!=='billing.promoQuote' ? sql`FOR UPDATE` : sql``}`)
      d.promotions=old.map(r=>decode(r) as NonNullable<DomainState['promotions']>[number])
      const row=old[0]
      repo.window?.guard(row ? sql`EXISTS (SELECT 1 FROM promotions WHERE id=${code} AND status=${row.status} AND expires_at=${row.expires_at})` :
        sql`NOT EXISTS(SELECT 1 FROM promotions WHERE id=${code})`)
      if(name==='billing.promoCreate' || name==='billing.promoState') await repo.window?.global()
    }
    if (name === 'billing.promoQuote' || name === 'billing.promoCreate' || name === 'billing.plan' || name === 'billing.gift' || name === 'trial.invite' || (name === 'redeem.create' && input.planId))
      await this.plan(name === 'billing.plan' ? item : text(input.planId))
    // @end
    switch (name) {
      case 'workspace.read': return this.view(id, false)
      case 'admin.read': return this.view(undefined, true)
      case 'account.password': return this.security(id)
      case 'user.update':
        await this.users(sql`WHERE id=${item}`)
        await this.owner()
        return this.security(item, true)
      case 'agent.revoke': s.agents = await this.owned('agentTokens', sql`WHERE id=${item}`); break // @only agents
      case 'delivery.retry': s.deliveries = await repo.list('outboxDeliveries', sql`WHERE id=${item}`); break
      // @module agents
      case 'serviceAccount.rotate': {
        s.agents = await this.owned('agentTokens', sql`WHERE id=${item}`)
        // Keep already-submitted requests attributable without permitting old credentials' pending writes.
        const [{n}] = await repo.rows(sql`SELECT COUNT(*) AS n FROM approvals WHERE agent_id=${item} AND status='pending'`)
        if (Number(n)) repo.writes.push({query:sql`UPDATE approvals SET status='rejected',decided_at=${this.now} WHERE agent_id=${item} AND status='pending'`, expected:Number(n)})
        break
      }
      case 'approval.decide': {
        s.approvals = await this.owned('approvals', sql`WHERE id=${item}`)
        const approval = s.approvals[0]
        if (approval?.status !== 'pending' || input.approve !== true) break
        s.agents = await this.owned('agentTokens', sql`WHERE id=${approval.agentId} AND ${activePrincipal}`)
        const owner = s.agents[0]?.userId
        if (!owner) break
        await this.users(sql`WHERE id=${owner}`)
        await this.roles(sql`id IN (SELECT role_id FROM user_roles WHERE user_id=${owner})`)
        await this.action(owner, approval.operation, approval.input)
        break
      }
      // @end
      case 'submission.create': // @only showcase
      case 'billing.settings': return this.config('settings') // @only billing
      // @module affiliate
      case 'affiliate.review':
        d.partners = await this.owned('affiliatePartners', sql`WHERE id=${item}`)
        break
      case 'affiliate.portal': case 'affiliate.apply': case 'affiliate.channel': case 'affiliate.channelState':
        await this.space(id)
        d.partners = await repo.list('affiliatePartners', sql`WHERE user_id=${id} ${newest} LIMIT 1`)
        d.channels = await repo.list('affiliateChannels', sql`WHERE user_id=${id} ${newest}`)
        break
      case 'affiliate.configure': return this.config('policy')
      case 'affiliate.withdraw': return this.commissions(id)
      case 'affiliate.decide':
        d.withdrawals = await this.owned('withdrawals', sql`WHERE id=${item}`)
        if (d.withdrawals[0]?.status === 'pending' && input.approve) {
          const owner = d.withdrawals[0].userId
          await this.commissions(owner)
          d.affiliatePayments = await repo.list('affiliatePayments', sql`WHERE user_id=${owner}`)
          d.allocations = await repo.list('affiliateAllocations', sql`WHERE payout_id IN (SELECT id FROM affiliate_payments WHERE user_id=${owner})`)
        }
        break
      // @end
      // @module billing
      case 'billing.checkout': case 'billing.renew': case 'billing.cancel': {
        const w = await this.space(id)
        d.subscriptions = await repo.list('subscriptions', sql`WHERE workspace_id=${w} ${newest} LIMIT 1`)
        if (name === 'billing.cancel') break
        const planId = name === 'billing.renew' ? d.subscriptions[0]?.planId : text(input.planId)
        await this.plan(planId ?? '')
        if (product.lifetime && planId === product.lifetime.id) {
          d.orders = await repo.list('orders', sql`WHERE workspace_id=${w} AND plan_id=${planId}
            AND status IN ('paid','pending')`)
        } else if (d.catalog?.[0]?.interval === 'once') {
          d.orders = await repo.list('orders', sql`WHERE workspace_id=${w} AND plan_id=${planId ?? ''}
            AND status='pending' AND ${repo.json('checkout_json','processing')} IS NOT NULL LIMIT 1`)
        } else d.orders = await repo.list('orders', sql`WHERE workspace_id=${w}
          AND "interval"<>'once' AND (status='pending' OR (status='paid' AND period_start>${this.now}))`)
        break
      }
      case 'billing.order':
        d.orders = await repo.list('orders', sql`WHERE id=${text(input.orderId)} AND workspace_id=${await this.space(id)} AND user_id=${id}`)
        break
      case 'billing.pay': return this.settlement(sql`id=${text(input.orderId)} AND user_id=${id}`)
      case 'billing.refund': return this.settlement(sql`id=${text(input.orderId)}`)
      // @end
      // @module showcase
      case 'submission.mine': case 'submission.resubmit': case 'submission.withdraw':
      case 'submission.review': case 'submission.unpublish': {
        const ownerOnly = !['submission.review', 'submission.unpublish'].includes(name)
        d.submissions = await this.owned('submissions', ownerOnly
          ? sql`WHERE id=${item} AND user_id=${id} AND workspace_id=${await this.space(id)}` : sql`WHERE id=${item}`)
        const entry = d.submissions[0]
        if (entry && name !== 'submission.mine') d.orders = await repo.list('orders',
          sql`WHERE id=${entry.orderId} AND user_id=${entry.userId} AND workspace_id=${await this.space(entry.userId)}`)
        break
      }
      // @end
      // @module billing
      case 'trial.invite': case 'trial.accept': case 'trial.revoke': {
        const target = name === 'trial.accept' ? id : user
        if (name !== 'trial.accept' && !(await this.users(sql`WHERE id=${target}`)).length) break
        if (name === 'trial.invite') check(!s.disabled[target], '账户已停用', 409)
        const w = await this.space(target)
        d.trials = await repo.list('trialInvitations', sql`WHERE workspace_id=${w} AND user_id=${target}
          AND (id=${item} OR (status='invited' AND invite_until>${this.now}) OR (status='active' AND expires_at>${this.now}))`)
        d.subscriptions = await repo.list('subscriptions', sql`WHERE workspace_id=${w} AND expires_at>${this.now}`)
        d.memberships = await repo.list('memberships', sql`WHERE workspace_id=${w} AND expires_at>${this.now} AND (starts_at IS NULL OR expires_at>starts_at)`)
        if (name !== 'trial.invite') await this.wallet(target, { batch: item })
        break
      }
      case 'credits.grant': case 'credits.deduct': case 'billing.gift':
        if (!(await this.users(sql`WHERE id=${user}`)).length) break
        if (name === 'billing.gift') d.memberships = await repo.list('memberships', sql`WHERE user_id=${user} AND (starts_at IS NULL OR expires_at>starts_at) ORDER BY expires_at DESC, created_at DESC, id DESC LIMIT 1`)
        return this.wallet(user)
      case 'redeem.campaignState':
        d.redeemCampaigns = await repo.list('redeemCampaigns', sql`WHERE id=${item}`)
        break
      case 'redeem.codeState':
        await this.codes(sql`WHERE code=${text(input.code).toUpperCase()} ${repo.pg ? sql`FOR UPDATE` : sql``}`)
        break
      case 'redeem.revoke': {
        if (!(await this.users(sql`WHERE id=${user}`)).length) break
        const w = await this.space(user)
        d.redeemClaims = await repo.list('redeemClaims', sql`WHERE code=${text(input.code).toUpperCase()}
          AND user_id=${user} AND workspace_id=${w} ${repo.pg ? sql`FOR UPDATE` : sql``}`)
        const grantId = d.redeemClaims[0]?.rights?.grantId
        if (!grantId || d.redeemClaims[0].rights?.revokedAt !== undefined) break
        d.memberships = await repo.list('memberships', sql`WHERE user_id=${user} AND workspace_id=${w}
          AND (id=${grantId} OR expires_at>${this.now})`)
        return this.wallet(user, { batch: grantId })
      }
      case 'credits.redeem': {
        const code = text(input.code).toUpperCase()
        await this.codes(sql`WHERE code=${code}`)
        if (!d.codes.length) break
        const campaignId = d.codes[0].campaignId
        if (campaignId) {
          d.redeemCampaigns = await repo.list('redeemCampaigns', sql`WHERE id=${campaignId} ${repo.pg ? sql`FOR SHARE` : sql``}`)
          d.redeemCampaignClaims = await repo.list('redeemCampaignClaims', sql`WHERE campaign_id=${campaignId} AND user_id=${id}`)
        }
        if ((await repo.rows(sql`SELECT 1 FROM redeem_claims WHERE code=${code} AND user_id=${id}`)).length)
          d.codes[0].usedBy.push(id)
        if (d.codes[0].planId) d.memberships = await repo.list('memberships', sql`WHERE user_id=${id} AND (starts_at IS NULL OR expires_at>starts_at) ORDER BY expires_at DESC, created_at DESC, id DESC LIMIT 1`)
        return this.wallet(id)
      }
      // @end
      // @module content
      case 'post.get':
        d.posts = await repo.list('posts', sql`WHERE slug=${text(input.slug)}`)
        break
      case 'post.publish': case 'post.remove':
        check(!(await repo.rows(sql`SELECT id FROM post_works WHERE id=${item} OR slug=${text(input.slug).toLowerCase()}`)).length,
          '此文章已启用修订管理，请在文章编辑器中操作',409)
        d.posts = await repo.list('posts', sql`WHERE id=${item} OR slug=${text(input.slug).toLowerCase()}`)
        if(name==='post.publish'){
          const category=text(input.category).trim().normalize('NFC')
          if(category && !d.posts.some(p=>p.id===item && p.category===category)){
            const [entry]=await repo.rows(sql`SELECT retired_at FROM post_categories WHERE key=${category.toLowerCase()}`)
            check(entry?.retired_at==null,'Choose an active category',409)
          }
        }
        break
      // @end
      // @module support
      case 'ticket.reopen': case 'ticket.reopenAny': case 'ticket.respond': case 'ticket.resolve': case 'ticket.reply': case 'ticket.close':
        d.tickets = await this.owned('tickets', sql`WHERE id=${item}`)
        for (const ticket of d.tickets) ticket.messages = []
        break
      // @end
      case 'notification.read':
        d.outbox = await repo.list('inboxMessages', sql`WHERE user_id=${id} AND NOT "read"`)
        break
    }
  }

  // @module billing
  async codes(tail: SQL) {
    const rows = await this.repo.list<DomainState['codes'][number] & { limitCount: number }>('redeemCodes', tail)
    this.s.domain.codes = rows.map(({ limitCount, ...row }) => ({ ...row, limit: limitCount, usedBy: [] }))
  }
  // @end

  async overview(offset: number) {
    const repo = this.repo
    const start = (Math.floor((this.now - offset) / day) - 6) * day + offset
    const metrics = [
      sql`(SELECT COUNT(*) FROM users) AS registered`,
      sql`(SELECT COUNT(DISTINCT user_id) FROM tasks WHERE status='succeeded') AS generated`, // @only ai
      // @module billing
      sql`(SELECT COUNT(DISTINCT user_id) FROM orders) AS checkout`,
      sql`(SELECT COUNT(DISTINCT user_id) FROM orders WHERE paid_at IS NOT NULL) AS paid`,
      // @end
      sql`(SELECT COUNT(*) FROM tickets WHERE status='open') AS tickets`, // @only support
      sql`(SELECT COUNT(*) FROM approvals WHERE status='pending') AS approvals`, // @only agents
      sql`(SELECT COUNT(*) FROM submissions WHERE status='pending') AS submissions`, // @only showcase
      sql`(SELECT COUNT(*) FROM withdrawals WHERE status='pending') AS withdrawals`, // @only affiliate
      sql`(SELECT COUNT(*) FROM outbox_deliveries WHERE status='failed') AS deliveries`,
    ]
    const [counts] = await repo.rows(sql`SELECT ${sql.join(metrics, sql`, `)}`)
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = new Date(start + i * day - offset)
      return { date: (date.getUTCMonth() + 1) + '/' + date.getUTCDate(), accounts: 0, orders: 0 }
    })
    const series: ('accounts' | 'orders')[] = ['accounts']
    series.push('orders') // @only billing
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

  // @module billing
  async totals(id: string, workspace: string) {
    const repo = this.repo, d = this.s.domain
    const mine = sql`WHERE workspace_id=${workspace}`
    let reserved = sql`0`
    reserved = sql`(SELECT COALESCE(SUM(cost),0) FROM tasks ${mine} AND status='pending')` // @only ai
    const [wallet] = await repo.rows(sql`SELECT
      (SELECT COALESCE(SUM(amount),0) FROM credit_ledger ${mine}) -
      (SELECT COALESCE(SUM(remaining),0) FROM credit_batches ${mine} AND expires_at<=${this.now}) AS balance,
      ${reserved} AS reserved`)
    d.walletTotals = { balance: Number(wallet.balance), reserved: Number(wallet.reserved) }
    // @module affiliate
    const [account] = await repo.rows(sql`SELECT
      (SELECT COUNT(*) FROM referrals WHERE invited_by=${id}) AS invited,
      (SELECT COALESCE(SUM(amount),0) FROM withdrawals ${mine} AND status='pending') AS pending,
      (SELECT COALESCE(SUM(amount),0) FROM withdrawals ${mine} AND status='paid') AS paid,
      COALESCE(SUM(CASE WHEN unlock_at>${this.now} THEN amount ELSE 0 END),0) AS frozen,
      COALESCE(SUM(CASE WHEN unlock_at>${this.now} THEN 0 ELSE amount END),0) AS earned
      FROM (SELECT CAST(${repo.json('commission_json', 'amount')} AS BIGINT) AS amount,
        CAST(${repo.json('commission_json', 'availableAt')} AS BIGINT) AS unlock_at
        FROM orders WHERE status='paid' AND currency='USD' AND ${repo.json('commission_json', 'userId')}=${id}) AS commissions`)
    d.affiliateTotals = { invited: Number(account.invited), pending: Number(account.pending), paid: Number(account.paid),
      earned: Number(account.earned), frozen: Number(account.frozen) }
    // @end
  }
  // @end

  async publicView(route: string) {
    await this.repo.window?.global(false)
    // @module billing
    // 非定价页也不回退到默认商品。
    this.s.domain.catalog = []
    if (!enabled('billing')) return
    if (route === '/pricing') await this.catalogPreview()
    if (route === '/welcome') {
      await this.catalogPage(await this.repo.list('plans', sql`WHERE enabled=1 ORDER BY sort_order, id LIMIT 3`,
        sql`id,name,price,cny_price,credits,"interval",enabled`), true)
    }
    if (route === '/pricing' || (route === '/' && enabled('ai'))) await this.config('settings')
    if (route === '/showcase' && enabled('showcase')) await this.config('settings') // @only showcase
    // @end
  }

  async view(id: string | undefined, admin: boolean, platform = false, offset = 0) {
    const s = this.s, d = s.domain, repo = this.repo
    await repo.window?.global(admin)
    await this.catalogPreview() // @only billing
    if (admin) {
      await this.overview(offset)
      if (platform) s.roleSummary = await repo.list('roles', newest, roleFields)
      if (!id) return
    }
    await this.config('settings') // @only billing
    await this.config('policy') // @only affiliate
    if (!id) return
    const w = await this.space(id)
    const mine = sql`WHERE workspace_id=${w}`
    const first = <K extends HistoryKey>(key: K) =>
      historyRows(repo, key, historySource(key, w, this.now), historySize + 1, 0, true)
    // @module billing
    await this.accessRights(w)
    await this.totals(id, w)
    d.ledger = await first('ledger')
    d.subscriptions = await repo.list('subscriptions', sql`${mine} ${newest} LIMIT 1`)
    // @end
    d.outbox = await first('notifications')
    d.referrals = await repo.list('referrals', sql`WHERE user_id=${id}`) // @only affiliate
    // @module ai
    d.tasks = await first('tasks')
    d.conversationSummaries = { userId: id, items: await conversationRows(repo, w, id, historySize + 1) }
    // @end
    d.orders = await first('orders') // @only billing
    d.tickets = await first('tickets') // @only support
    d.withdrawals = await first('withdrawals') // @only affiliate
    d.timeline = await first('timeline')
    d.ownSubmissions = await first('submissions') // @only showcase
    // @module agents
    if (platform) s.agents = await repo.list('agentTokens', sql`${mine} AND user_id=${id} ${newest} LIMIT ${historySize}`,
      sql`id,user_id,name,scopes_json,expires_at,created_at,revoked_at`)
    // @end
  }
}

// 将本次涉及的实体映射到各自的主键。未加载的子表保持原样。
function project(s: SelectedRecords, now: number) {
  const set = new Changes()
  const d = s.domain
  for (const user of s.users) set.add('users', {
    ...user, disabledAt: s.disabled[user.id],
  })
  for (const [userId,id] of Object.entries(s.credentialIds)) set.add('identityAccounts', { id, password:s.passwords[userId] })
  for (const item of s.sessions) set.add('identitySessions', { id:item.digest, userId:item.userId, expiresAt:item.expiresAt })
  for (const item of s.codes) set.add('verificationCodes', { createdAt: now, ...item })
  for (const role of s.roles) {
    set.add('roles', role)
    for (const userId of role.memberIds) set.add('userRoles', { roleId: role.id, userId })
  }
  // @module agents
  if (s.newServicePrincipal) set.add('serviceAccounts', s.newServicePrincipal)
  for (const agent of s.agents) set.add('agentTokens', agent)
  for (const item of s.approvals) {
    const userId = s.agents.find(a => a.id === item.agentId)?.userId
    set.add('approvals', { userId, ...item })
  }
  // @end
  for (const item of s.receipts) set.add('idempotencyReceipts', item)
  for (const [id, value] of Object.entries(s.credentials ?? {})) set.add('credentials', { id, ...value, updatedAt: now })
  for (const key of ['settings', 'policy'] as const) {
    if (d[key]) set.add('appConfig', { key, value: d[key], updatedAt: now })
  }
  // @module billing
  d.catalog?.forEach((plan, sortOrder) => set.add('plans', { sortOrder, ...plan }))
  for (const item of d.promotions ?? []) set.add('promotions',item)
  for (const item of d.subscriptions) set.add('subscriptions', item)
  for (const item of d.orders) set.add('orders', { currency: 'USD', ...item })
  for (const item of d.trials ?? []) set.add('trialInvitations', item)
  for (const item of d.memberships ?? []) set.add('memberships', item)
  for (const item of d.batches) set.add('creditBatches', { refunded: false, ...item })
  for (const item of d.ledger) set.add('creditLedger', item)
  // @end
  // @module ai
  for (const task of d.tasks) {
    set.add('tasks', task)
    for (const hold of task.holds) set.add('taskHolds', { taskId: task.id, ...hold })
  }
  // @end
  for (const item of d.posts) set.add('posts', item) // @only content
  // @module support
  for (const item of d.tickets) {
    set.add('tickets', item)
    for (const message of item.messages) set.add('ticketMessages', { id: crypto.randomUUID(), ticketId: item.id, ...message })
  }
  // @end
  for (const item of d.submissions) set.add('submissions', item) // @only showcase
  // @module affiliate
  for (const item of d.partners ?? []) set.add('affiliatePartners', item)
  for (const item of d.channels ?? []) set.add('affiliateChannels', item)
  for (const item of d.sources ?? []) set.add('affiliateSources', item)
  for (const item of d.affiliatePayments ?? []) set.add('affiliatePayments', item)
  for (const item of d.allocations ?? []) set.add('affiliateAllocations', item)
  // @end
  for (const item of d.referrals) set.add('referrals', item) // @only affiliate
  // @module billing
  for (const item of d.redeemCampaigns ?? []) set.add('redeemCampaigns', item)
  for (const item of d.codes) {
    set.add('redeemCodes', { ...item, limitCount: item.limit, usedCount: item.usedCount ?? item.usedBy.length })
    for (const userId of item.usedBy) set.add('redeemClaims', { code: item.code, userId, claimedAt: now })
  }
  // Prefer the complete claim when the legacy projection includes the same (code, user).
  for (const item of d.redeemClaims ?? []) set.add('redeemClaims', item)
  for (const item of d.redeemCampaignClaims ?? []) set.add('redeemCampaignClaims', item)
  // @end
  for (const item of d.withdrawals) set.add('withdrawals', item) // @only affiliate
  for (const item of d.timeline) set.add('timelineEvents', item)
  for (const item of d.outbox) set.add('inboxMessages', item)
  if (s.signupOrigin) set.add('signupOrigins', s.signupOrigin)
  for (const item of s.audit) set.add('auditLogs', item)
  for (const item of s.deliveries) set.add('outboxDeliveries', { payload: {}, ...item })
  return set
}

export function read(db: RelationalDb, load: Load, scope?: Scope) {
  return access(db, async repo => {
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
    const before = project(s, now)
    const users = new Set(s.users.map(u => u.id))
    const failed = new Set(s.deliveries.filter(d => d.status === 'failed').map(d => d.id))
    const result = change(s)
    const wake = s.deliveries.filter(d => failed.has(d.id) && d.status === 'pending').map(d => d.id)
    const spaces = new Changes()
    for (const user of s.users) {
      if (users.has(user.id)) continue
      const id = crypto.randomUUID()
      q.spaces.set(user.id, id)
      spaces.add('workspaces', { id, name: user.name, kind: 'personal', ownerUserId: user.id, createdAt: user.createdAt })
      spaces.add('workspaceMembers', { workspaceId: id, userId: user.id, role: 'owner' })
      // @module billing
      if (!s.ownerId && !s.domain.catalog && enabled('billing') && await prepareCatalog(repo, now))
        s.domain.catalog = catalog(s.domain)
      // @end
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
    const after = project(s, now)
    const next = new Changes()
    // @module billing
    if (!spaces.entries.size) for (const [key, entry] of after.entries) {
      if (entry.key === 'plans' && !before.entries.has(key)) {
        const [max] = await repo.rows(sql`SELECT COALESCE(MAX(sort_order), -1) AS n FROM plans`)
        entry.row.sort_order = Number(max.n) + 1
      }
    }
    // @end
    for (const [key, entry] of after.entries) if (entry.key === 'users') next.entries.set(key, entry)
    for (const [key, entry] of spaces.entries) next.entries.set(key, entry)
    for (const [key, entry] of after.entries) {
      next.entries.set(key, entry)
      const { row } = entry
      if (!before.entries.has(key) && row.user_id && row.user_id !== 'system' &&
          columns(entry.key).some(c => c.name === 'workspace_id')) await q.space(String(row.user_id))
    }
    repo.writes.push(...before.diff(next, Date.now(), q.spaces))
    return { result, wake }
  }, scope)
  // Transaction retries can discard candidate event IDs. Only the committed attempt may wake a claimant.
  if (wake.length) {
    try { db.policy?.afterCommit?.(wake) } catch { /* Request lifetime ended; cron will pick up pending rows. */ }
  }
  return result
}

// @module billing
// 注册和旧库补齐共用同一标记。已有商品或管理员清空过的目录都保持原样。
const seedKey = 'module:billing:seeded'
async function prepareCatalog(repo: Repo, now: number, dryRun = false, hasPlans = true) {
  const key = seedKey
  const populated = hasPlans ? sql`EXISTS(SELECT 1 FROM plans)` : sql`FALSE`
  const [state] = await repo.rows(sql`SELECT ${populated} AS populated,
    EXISTS(SELECT 1 FROM app_config WHERE key=${key}) AS marked`)
  if (state.marked) return false
  if (!dryRun) repo.writes.push({ query: insert('appConfig', { key, value_json: 'true', updated_at: now }), expected: 1 })
  return !state.populated
}
// @end

// @module affiliate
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

export async function ensureReferral(db: RelationalDb, userId: string) {
  if (!enabled('affiliate')) return
  return access(db, async repo => {
    const q = new Selection(repo, db)
    await q.space(userId)
    const [existing] = await repo.list<DomainState['referrals'][number]>('referrals', sql`WHERE user_id=${userId}`)
    if (existing) return existing
    const row = newReferral(userId, q.now)
    insertReferrals(repo, [row])
    return row
  }, { workspaces: [], queueKey: userId })
}
// @end

// isolated 会按请求包装连接，atomic 在同一数据库实例上保持不变。空库不缓存，允许随后导入用户。
const reconciled = new WeakMap<RelationalDb['atomic'], string>()
const moduleSet = () => [enabled('billing'), enabled('affiliate')].join(',')
type ReconcileOptions = { batchSize?: number; dryRun?: boolean; drain?: boolean }

// CLI 预演直接读取历史库，此时新安装的模块可能尚未建表。
export async function previewModules(repo: Repo, tables?: string[]) {
  const result = { billingSeeded: false, referralsBackfilled: 0, remainingReferrals: 0, dryRun: true }
  if (tables && !tables.includes('users')) return result
  if (!(await repo.rows(sql`SELECT 1 FROM users LIMIT 1`)).length) return result
  if (enabled('billing')) result.billingSeeded = await prepareCatalog(repo, Date.now(), true, tables?.includes('plans')) // @only billing
  if (enabled('affiliate')) result.remainingReferrals = await countMissing(repo, tables?.includes('referrals')) // @only affiliate
  return result
}

async function reconcileBatch(db: RelationalDb, size: number, count: boolean, pending?: number) {
  return access(db, async repo => {
    if (!(await repo.rows(sql`SELECT 1 FROM users LIMIT 1`)).length) return
    const now = Date.now()
    let billingSeeded = false
    // @module billing
    if (enabled('billing') && pending === undefined) {
      billingSeeded = await prepareCatalog(repo, now)
      if (billingSeeded) {
        const plans = new Changes()
        catalog(emptyRecords().domain).forEach((plan, sortOrder) => plans.add('plans', { ...plan, sortOrder }))
        repo.writes.push(...new Changes().diff(plans, now, new Map()))
      }
    }
    // @end
    let remainingReferrals = 0, referralsBackfilled = 0
    // @module affiliate
    if (enabled('affiliate') && size > 0) {
      const [saved] = await repo.rows(sql`SELECT value_json FROM app_config WHERE key=${cursorKey}`)
      const after: Cursor | undefined = saved && JSON.parse(String(saved.value_json))
      const next = after ? sql`AND (u.created_at, u.id) > (${after.createdAt}, ${after.id})` : sql``
      const missing = await repo.rows(sql`SELECT u.id,u.created_at ${missingReferrals()} ${next}
        ORDER BY u.created_at, u.id LIMIT ${size}`)
      referralsBackfilled = missing.length
      // 连续处理时只在首批和到达末尾时核对总数，兼顾并发补码和较早注册的导入账户。
      if (count) {
        const total = pending === undefined || missing.length < size || pending <= size ? await countMissing(repo) : pending
        remainingReferrals = Math.max(0, total - referralsBackfilled)
      }
      insertReferrals(repo, missing.map(row => newReferral(String(row.id), now)))
      const last = missing.at(-1)
      if (last && missing.length === size && (!count || remainingReferrals > 0)) {
        const value = JSON.stringify({ id: String(last.id), createdAt: Number(last.created_at) })
        repo.writes.push({ query: saved
          ? sql`UPDATE app_config SET value_json=${value}, updated_at=${now}
              WHERE key=${cursorKey} AND value_json=${saved.value_json}`
          : insert('appConfig', { key: cursorKey, value_json: value, updated_at: now }), expected: 1 })
      } else if (saved) {
        repo.writes.push({ query: sql`DELETE FROM app_config WHERE key=${cursorKey} AND value_json=${saved.value_json}`, expected: 1 })
      }
    }
    // @end
    return { billingSeeded, referralsBackfilled, remainingReferrals }
  }, { global: true })
}

export async function reconcileModules(db: RelationalDb, options: ReconcileOptions = {}) {
  const { batchSize = 200, dryRun = false, drain = false } = options
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000)
    throw new RangeError('batchSize 必须是 1 到 1000 的整数')
  if (dryRun) return access(db, repo => previewModules(repo), { global: true })
  const features = moduleSet()
  const summary = { billingSeeded: false, referralsBackfilled: 0, remainingReferrals: 0 }
  if (!enabled('billing') && !enabled('affiliate')) return summary
  reconciled.delete(db.atomic)
  let pending: number | undefined
  do {
    const batch = await reconcileBatch(db, batchSize, true, pending)
    if (!batch) return summary
    summary.billingSeeded ||= batch.billingSeeded
    summary.referralsBackfilled += batch.referralsBackfilled
    summary.remainingReferrals = batch.remainingReferrals
    pending = batch.remainingReferrals
  } while (drain && summary.remainingReferrals)
  if (!summary.remainingReferrals) reconciled.set(db.atomic, features)
  return summary
}

// 请求和维护只取一批，避免在每次访问时统计全站。个人请求单独按用户补码。
async function automaticBatch(db: RelationalDb, size: number) {
  const features = moduleSet()
  if (!enabled('billing') && !enabled('affiliate')) return
  const batch = await reconcileBatch(db, size, false)
  if (batch && (!enabled('affiliate') || batch.referralsBackfilled < size)) reconciled.set(db.atomic, features)
}

// 按环境管理的管理员与手工授权分开。配置轮换时清理旧所有者的所有入口。
export async function reconcile(db: RelationalDb, personalRequest = false) {
  if (reconciled.get(db.atomic) !== moduleSet()) await automaticBatch(db, personalRequest ? 0 : 50)
  if (!db.policy) return
  const email = db.policy.adminEmail ?? ''
  // 常规请求只查询当前配置，发生轮换时在全局事务内重新判定。
  if (db.kind === 'd1' && (await db.rows(sql`SELECT 1 FROM app_config WHERE key='adminEmail'
    AND value_json=${JSON.stringify(email)}`)).length) return
  await access(db, async repo => {
    const [prior] = await repo.rows(sql`SELECT value_json FROM app_config WHERE key='adminEmail'`)
    if (prior?.value_json === JSON.stringify(email)) return
    const old = prior ? JSON.parse(String(prior.value_json)) : ''
    if (old) {
      const q = new Selection(repo, db)
      const [user] = await q.users(sql`WHERE email=${old}`)
      if (user) {
        await q.security(user.id, true)
        const before = project(q.s, q.now)
        q.s.users[0].role = 'user'
        q.s.sessions = []
        q.s.codes = []
        for (const agent of q.s.agents) agent.revokedAt = q.now
        for (const group of q.s.roles) {
          group.memberIds = group.memberIds.filter(id => id !== user.id)
          group.revision++
          group.updatedAt = q.now
        }
        repo.writes.push(...before.diff(project(q.s, q.now), q.now, q.spaces))
      }
    }
    if (email) {
      const [owner] = await new Selection(repo, db).users(sql`WHERE email=${email}`)
      if (owner?.verified) repo.writes.push({ query: sql`UPDATE users SET role='admin' WHERE id=${owner.id}`, expected: 1 })
    }
    const row = { key: 'adminEmail', value_json: JSON.stringify(email), updated_at: Date.now() }
    repo.writes.push({ query: prior ? sql`UPDATE app_config SET value_json=${row.value_json}, updated_at=${row.updated_at}
      WHERE key='adminEmail' AND value_json=${prior.value_json}` : insert('appConfig', row), expected: 1 })
  }, { global: true })
}

// 定时任务按工作区释放超时预占。发现与处理之间任务可能已完成，事务内重新筛选。
export async function maintain(db: RelationalDb) {
  const now = Date.now()
  await db.prune(now)
  if (enabled('affiliate')) await automaticBatch(db, 100) // @only affiliate
  const due = await access(db, async repo => {
    for (const [table, key, condition] of [
      ['identity_sessions', 'id', sql`expires_at<=${aliveAt(repo.pg, now)}`],
      ['identity_verifications', 'id', sql`expires_at<=${aliveAt(repo.pg, now)}`],
      ['identity_challenges', 'id', sql`expires_at<=${now}`],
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
    return db.mode === 'sandbox' ? [] : repo.rows(sql`SELECT DISTINCT user_id FROM tasks WHERE ${overdue(now)} LIMIT 8`) // @only ai
  }, { global: true, aggregate: true })
  // @module ai
  for (const { user_id } of due) {
    await write(db, q => q.wallet(String(user_id)), s => {
      expire(s.domain, Date.now())
      for (const task of s.domain.tasks) settle(s.domain, task, Date.now(), false, '等待生成超时')
    }, { workspaces: [] })
  }
  // @end
}

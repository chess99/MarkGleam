import { DomainError } from '../contracts/messages.ts'
import { moduleStores } from './modules.ts'
import { requestLanguage, localizedResults } from './request-locale.ts'
import { siteHealth } from './site-health.ts'
import { access, readOnly } from './db/repo.ts'
import { read, write, Selection } from './db/select.ts'
import { sql } from 'drizzle-orm'
import { historyKeys, queries, type Filter } from '../domain/queries.ts'
import { historyPage, search } from './db/search.ts'
import { changeRole, permissions, roleScopes } from './roles.ts'
import { testService, updateUser } from './admin.ts'
import { canUseAgents, enabled } from '../product.ts'
import { available, featureFor } from './features.ts'
import { operations, rulesFor, type User } from '../domain/index.ts'
import { domainModules } from '../domain/modules.ts'
import { derive, newPassword, sessionDigest, sessionUser, verifyPassword } from './auth.ts'
import { check, context, day, nameOf, record, run, secret, sha, type Agent, type Input, type Settings, type SelectedRecords } from './model.ts'
import { HttpError, type RelationalDb } from './storage.ts'

export type Actor = { user: User; agent?: Agent }
export function permitted(s: SelectedRecords, user: User, agent?: Agent) {
  const granted = permissions(s, user, agent)
  const serviceScopes = agent?.credentialVersion ? new Set(roleScopes().map(o => o.name)) : undefined
  return operations.filter(o => available(o.name) && o.role !== 'system' &&
    (o.name !== 'my.agents' || canUseAgents(user)) &&
    (o.role === 'user' || user.role === 'admin' || granted.includes(o.name)) &&
    (!agent || (!o.browserOnly && agent.scopes.includes(o.name))) &&
    (!serviceScopes || (user.role === 'admin' && user.verified && serviceScopes.has(o.name))))
}

// A privileged mutation can never become autonomous by loosening a display annotation.
function needsApproval(op: (typeof operations)[number]) {
  return !!op.approval || (op.role === 'admin' && op.write)
}

function actionContext(s: SelectedRecords, env: Settings, user: User, agent?: Agent) {
  return { ...context(s, env, user), permissions: permissions(s, user, agent), machine: !!agent }
}

const usedCredentials = new WeakMap<Request,{id:string;digest:string;lastUsedAt?:number}>()
export async function finishCredentialUsage(db:RelationalDb,req:Request) {
  const use=usedCredentials.get(req)
  if (!use) return
  usedCredentials.delete(req)
  const now=Date.now(),since=now-60_000
  if (use.lastUsedAt && use.lastUsedAt>since) return
  await db.atomic([{query:sql`UPDATE agent_tokens SET last_used_at=${now} WHERE id=${use.id} AND digest=${use.digest}
    AND revoked_at IS NULL AND expires_at>${now} AND (last_used_at IS NULL OR last_used_at<=${since})`,expected:1}]).catch(error=>{
      // An intervening request advanced last-used, or the key was rotated/revoked.
      if (!(error instanceof HttpError && error.status===409)) throw error
    })
}
export async function identify(req: Request, bearerOnly = false) {
  const authorization = req.headers.get('authorization')
  if (authorization || bearerOnly) {
    check(enabled('agents'), '未启用令牌', 403)
    check(authorization?.startsWith('Bearer '), '请提供 API 令牌', 401)
    const digest = await sha(authorization!.slice(7))
    return Object.assign((s: SelectedRecords): Actor => {
      const agent = s.agents.find(v => v.digest === digest && !v.revokedAt && v.expiresAt > Date.now() && !s.disabled[v.userId])
      const user = s.users.find(v => v.id === agent?.userId)
      check(agent && user && canUseAgents(user) && (!agent.credentialVersion || (user.role === 'admin' && user.verified)), '令牌无效或已撤销', 401)
      usedCredentials.set(req,{id:agent.id,digest,lastUsedAt:agent.lastUsedAt})
      return { user, agent }
    }, { bearer: digest })
  }
  check(!authorization && !bearerOnly, '需要浏览器会话', 403)
  const digest = await sessionDigest(req)
  return Object.assign((s: SelectedRecords): Actor => {
    const user = sessionUser(s, digest)
    check(user, '请先登录', 401)
    return { user }
  }, { session: digest })
}
export function publicAgent({ digest, ...rest }: Agent) { return rest }

// 预览、提交和执行审批共用操作所属模块的报价规则。
function approvalQuote(s: SelectedRecords['domain'], name: string, input: Input, result: unknown) {
  return domainModules.find(m => m.name === featureFor(name))?.approvalQuote?.(s, name, input, result)
}

function decide(s: SelectedRecords, env: Settings, input: Input, user: User) {
  check(user.role === 'admin', '需要管理员权限', 403)
  const item = s.approvals.find(a => a.id === input.id)
  check(item && item.status === 'pending', '申请不存在或已处理', 409)
  check(typeof input.approve === 'boolean', '请指定审批决定')
  if (input.approve) {
    const agent = s.agents.find(a => a.id === item.agentId && !a.revokedAt && a.expiresAt > Date.now() && !s.disabled[a.userId])
    const owner = s.users.find(u => u.id === agent?.userId)
    check(agent && owner && canUseAgents(owner) &&
      (!agent.credentialVersion || (owner.role === 'admin' && owner.verified)) && permitted(s, owner, agent).some(v => v.name === item.operation), '授权已失效', 403)
    rulesFor(item.operation)?.checkApproval?.(s.domain, item.quote)
    const started=Date.now()
    const result = run(s, actionContext(s, env, owner, agent), item.operation, item.input)
    const quote = approvalQuote(s.domain, item.operation, item.input, result)
    // 在执行事务中比较，价格、积分或币种已变化时整笔回滚，旧版无快照申请须重新发起。
    check(canonical(quote) === canonical(item.quote), '报价已变更或缺失，请拒绝旧申请后重新提交', 409)
    const event = auditName(item.operation, result)
    record(s, owner.id, event, agent.serviceAccountId || agent.id, undefined,{status:'approved',
      targetId:opaqueTarget(item.input,result && typeof result==='object'?result as Input:{}) ?? item.id,
      durationMs:Math.max(0,Date.now()-started)})
  }
  item.status = input.approve ? 'approved' : 'rejected'
  item.decidedAt = Date.now()
  return { status: item.status }
}

function auditName(name: string, result: unknown) {
  const suffix = rulesFor(name)?.auditSuffix?.(result)
  return suffix ? name + '.' + suffix : name
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v))
      return Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
    return v
  })
}

export async function action(store: RelationalDb, env: Settings, req: Request, name: string, input: Input, key: unknown, preview: boolean) {
  let authenticated:Actor|undefined
  const started=Date.now()
  const operation=operations.find(o=>o.name===name)
  const attempted=async (state:string)=>{
    // Browser queries, including validation failures, never mutate persistent state.
    // Audit authorized machine calls, and browser attempts at actual business writes.
    if (!authenticated || !operation || preview || name==='audit.list' ||
      (!authenticated.agent && !operation.write)) return
    const {user,agent}=authenticated
    const target=opaqueTarget(input)
    await store.atomic([{query:sql`INSERT INTO audit_logs(id,user_id,agent_id,operation,status,target_id,duration_ms,created_at)
      VALUES(${crypto.randomUUID()},${user.id},${agent?.serviceAccountId || agent?.id || null},${name},${state},
        ${target ?? null},${Math.min(2147483647,Math.max(0,Date.now()-started))},${Date.now()})`,expected:1}])
  }
  try {
    const result=await perform(store,env,req,name,input,key,preview,started,operation,actor=>{authenticated=actor})
    // 在事务提交后按这一次请求的语言渲染。回执保留消息码，跨语言重放不会沿用首次请求的文案。
    const payload = preview && result && typeof result === 'object' && 'result' in result ? result.result : result
    localizedResults(name, payload, requestLanguage(req))
    if (operation && !operation.write)
      await attempted('read').catch(()=>console.warn('Read audit unavailable'))
    return result
  } catch (error) {
    await attempted((error instanceof HttpError || error instanceof DomainError) && error.status<500?'failed':'unknown').catch(()=>console.warn('Attempt audit unavailable'))
    throw error
  }
}

function opaqueTarget(input:Input,result:Input={}) {
  return [result.approvalId,result.orderId,result.taskId,result.id,input.orderId,input.userId,input.id].find((v):v is string =>
    typeof v==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v))
}

async function perform(store:RelationalDb,env:Settings,req:Request,name:string,input:Input,key:unknown,preview:boolean,
  started:number,operation:(typeof operations)[number]|undefined,authorized:(actor:Actor)=>void) {
  check(available(name), '该模块未启用', 403)
  const identifyActor = await identify(req)
  if (operation && (preview || !operation.write)) return (operation.write ? access : readOnly)(store, async repo => {
    const q = new Selection(repo, store)
    await q.identity(identifyActor)
    const { user, agent } = identifyActor(q.s)
    check(permitted(q.s, user, agent).includes(operation), '无权执行该操作', 403)
    authorized({user,agent})
    await q.action(user.id, name, input)
    const ctx = actionContext(q.s, env, user, agent)
    const raw = run(q.s, ctx, name, input)
    let result: unknown = raw
    const query = moduleStores.find(m => m.name === featureFor(name))?.queries?.[name]
    const history = historyKeys.find(key => name === 'my.' + key)
    if (name === 'site.health') {
      result = await siteHealth(repo, store.mode, q.now, enabled('billing') && ctx.salesPaused)
    } else if (history) {
      result = await historyPage(repo, history, await q.space(user.id), q.now, raw as Filter)
    } else if (query) {
      result = await query({ q, raw, userId: user.id, context: ctx })
    } else if (queries.some(v => v.meta.name === name)) {
      result = await search(repo, name, raw as Filter, user.role === 'admin' && !agent)
    }
    return preview ? { preview: true, approval: !!agent && needsApproval(operation), result: rulesFor(name)?.hidePreviewResult ? {} : result,
      quote: approvalQuote(q.s.domain, name, input, result),
    } : result
  }, name.startsWith('my.') || rulesFor(name)?.workspaceRead
    ? { workspaces: [] } : undefined)
  const state = await read(store, q => q.identity(identifyActor, name === 'account.password'), { workspaces: [] })
  const actor = identifyActor(state)
  if (operation) {
    check(permitted(state, actor.user, actor.agent).includes(operation), '无权执行该操作', 403)
    authorized(actor)
  } else {
    check(!actor.agent, '令牌无权执行此操作', 403)
    check(!preview, '账户操作不支持预览')
  }
  check(typeof key === 'string' && /^[!-~]{1,128}$/.test(key), '请提供有效的 Idempotency-Key')
  const receiptKey = await sha(canonical([actor.user.id, actor.agent?.id, key]))
  const payload = canonical([name, input])
  // 修改密码请求的指纹同样需要抗离线猜测，不能保存密码的快速摘要。
  const fingerprint = name === 'account.password' ? await derive(payload, receiptKey) : await sha(payload)
  const command = moduleStores.find(module => module.name === featureFor(name))?.commands?.[name]
  const token = !command ? '' : (name.startsWith('serviceAccount.') ? 'tbsa_' : 'tb_') + secret()
  const digest = command ? await sha(token) : ''
  if (name === 'service.test') {
    check(actor.user.role === 'admin' && actor.user.verified, '需要管理员权限', 403)
    return testService(env, input.id)
  }
  const previous = state.passwords[actor.user.id]
  const session = await sessionDigest(req)
  let password: string | undefined
  if (name === 'account.password' && !await readOnly(store, async repo =>
    (await repo.rows(sql`SELECT 1 FROM idempotency_receipts WHERE key=${receiptKey} AND expires_at>${Date.now()}`)).length, { workspaces: [] })) {
    await verifyPassword(input.password, previous)
    password = await newPassword(input.newPassword)
  }
  return write(store, async q => {
    await q.identity(identifyActor, name === 'account.password')
    const { user, agent } = identifyActor(q.s)
    check(user.id === actor.user.id && agent?.id === actor.agent?.id, '身份已变化', 401)
    if (operation) check(permitted(q.s, user, agent).includes(operation), '授权已失效', 403)
    if (name === 'agent.create' || name === 'agent.revoke')
      check(!agent && canUseAgents(user), '需要管理员权限', 403)
    if (name.startsWith('role.') || ['approval.decide', 'user.update', 'delivery.retry'].includes(name))
      check(user.role === 'admin' && !agent, '需要管理员权限', 403)
    if (!await q.receipt(receiptKey)) {
      await q.action(user.id, name, input)
    }
  }, s => {
    const { user, agent } = identifyActor(s)
    if (name.startsWith('role.')) check(user.role === 'admin' && !agent, '仅管理员可修改权限组', 403)
    if (operation) check(permitted(s, user, agent).includes(operation), '授权已失效', 403)
    const receipt = s.receipts.find(v => v.key === receiptKey)
    if (receipt) {
      check(receipt.hash === fingerprint, '幂等键已被其他请求使用', 409)
      return receipt.result
    }
    let result: unknown = {}
    let event = name
    let cache: Input | undefined
    let roleChange: Input | undefined
    if (operation) {
      if (agent && needsApproval(operation)) {
        // 在副本中执行校验，审批时再根据最新状态执行一次。
        const copy = { ...s, domain: structuredClone(s.domain) }
        const draft = run(copy, actionContext(copy, env, copy.users.find(v => v.id === user.id)!, agent), name, input)
        const quote = approvalQuote(copy.domain, name, input, draft)
        const id = crypto.randomUUID()
        s.approvals.unshift({ id, agentId: agent.id, operation: name, input,
          quote,
          createdAt: Date.now(), status: 'pending' })
        s.domain.events.push({ eventType: 'approval.pending', userId: user.id, aggregateId: id, occurredAt: s.approvals[0].createdAt,
          facts: { actorId: agent.id, actorRole: 'agent' } })
        result = { approvalId: id, status: 'pending' }
        event = 'request.' + name
      }
      if (!agent || !needsApproval(operation)) result = run(s, actionContext(s, env, user, agent), name, input)
    } else if (name.startsWith('role.')) {
      const { id, revision, change } = changeRole(s, env, user, name, input)
      result = { id, revision }
      roleChange = { id, revision, ...change }
    } else if (name === 'delivery.retry') {
      check(user.role === 'admin', '需要管理员权限', 403)
      const delivery = s.deliveries.find(v => v.id === input.id && v.status === 'failed')
      check(delivery, '任务不在失败状态', 409)
      Object.assign(delivery, { status: 'pending', attempts: 0, nextAt: Date.now() })
    } else if (name === 'user.update') {
      updateUser(s, env, user, input)
      event = 'user.update.' + input.id
    } else if (name === 'account.update') {
      user.name = nameOf(input.name)
    } else if (name === 'account.password') {
      check(password && s.passwords[user.id] === previous, '账户已变化，请重试', 409)
      s.passwords[user.id] = password
      s.sessions = s.sessions.filter(v => v.userId !== user.id || v.digest === session)
      s.codes = s.codes.filter(v => v.userId !== user.id)
    }
    else {
      check(command, '操作不存在', 404)
      const outcome = command({ s, env, input, user, name, digest, token, decide, permitted })
      result = outcome.result
      event = outcome.event ?? name
      cache = outcome.cache
    }

    event = auditName(event, result)
    const r = result && typeof result==='object' ? result as Input : {}
    // Only opaque system IDs: never persist passwords, raw tokens, addresses, email or request bodies.
    const targetId=opaqueTarget(input,r)
    record(s,user.id,event,agent?.serviceAccountId || agent?.id,roleChange,{
      status:r.approvalId?'pending':r.status==='rejected'?'rejected':'succeeded',targetId,durationMs:Math.max(0,Date.now()-started)})
    const cached = cache ?? result
    s.receipts.push({ key: receiptKey, hash: fingerprint, result: cached, expiresAt: Date.now() + day })
    return result
  }, { workspaces: [], queueKey: actor.user.id })
}

import { aliveAt } from './identity/session.ts'
import { requestLanguage, localizedResults } from './request-locale.ts'
import { siteHealth } from './site-health.ts'
import { access } from './db/repo.ts'
import { read, write, Selection } from './db/select.ts'
import { ensureReferral } from './db/select.ts' // @only affiliate
import { sql } from 'drizzle-orm'
import { historyKeys, queries, type Filter } from '../domain/queries.ts'
import { conversationPage } from './db/search.ts' // @only ai
import { businessRegister, signupCohorts } from './db/business-insights.ts' // @only billing
import { periodReport, type ReportInput } from './db/period-report.ts' // @only billing
import { affiliateLines, payoutExport } from './db/affiliate-lines.ts' // @only affiliate
import { historyPage, search } from './db/search.ts'
import { changeRole, permissions, roleScopes } from './roles.ts'
import { testService, updateUser } from './admin.ts'
import { enabled } from '../product.ts'
import { available, visible } from './features.ts'
import { historySize, type Plan } from '../domain/model.ts'
import { catalog } from '../domain/catalog.ts' // @only billing
import { operations, type User } from '../domain/index.ts'
import { approvalQuote } from '../domain/index.ts' // @only billing
import { derive, newPassword, sessionDigest, sessionUser, verifyPassword } from './auth.ts'
import { check, context, day, nameOf, record, run, secret, sha, type Agent, type Input, type Settings, type SelectedRecords } from './model.ts'
import { HttpError, type RelationalDb } from './storage.ts'

export type Actor = { user: User; agent?: Agent }
export function permitted(s: SelectedRecords, user: User, agent?: Agent) {
  const granted = permissions(s, user, agent)
  const serviceScopes = agent?.credentialVersion ? new Set(roleScopes().map(o => o.name)) : undefined
  return operations.filter(o => available(o.name) && o.role !== 'system' &&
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

// @module agents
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
// @end
export async function identify(req: Request, bearerOnly = false) {
  const authorization = req.headers.get('authorization')
  // @module agents
  if (authorization || bearerOnly) {
    check(enabled('agents'), '未启用令牌', 403)
    check(authorization?.startsWith('Bearer '), '请提供 API 令牌', 401)
    const digest = await sha(authorization!.slice(7))
    return Object.assign((s: SelectedRecords): Actor => {
      const agent = s.agents.find(v => v.digest === digest && !v.revokedAt && v.expiresAt > Date.now() && !s.disabled[v.userId])
      const user = s.users.find(v => v.id === agent?.userId)
      check(agent && user && (!agent.credentialVersion || (user.role === 'admin' && user.verified)), '令牌无效或已撤销', 401)
      usedCredentials.set(req,{id:agent.id,digest,lastUsedAt:agent.lastUsedAt})
      return { user, agent }
    }, { bearer: digest })
  }
  // @end
  check(!authorization && !bearerOnly, '需要浏览器会话', 403)
  const digest = await sessionDigest(req)
  return Object.assign((s: SelectedRecords): Actor => {
    const user = sessionUser(s, digest)
    check(user, '请先登录', 401)
    return { user }
  }, { session: digest })
}
// @module agents
export function publicAgent({ digest, ...rest }: Agent) { return rest }

function decide(s: SelectedRecords, env: Settings, input: Input, user: User) {
  check(user.role === 'admin', '需要管理员权限', 403)
  const item = s.approvals.find(a => a.id === input.id)
  check(item && item.status === 'pending', '申请不存在或已处理', 409)
  check(typeof input.approve === 'boolean', '请指定审批决定')
  if (input.approve) {
    const agent = s.agents.find(a => a.id === item.agentId && !a.revokedAt && a.expiresAt > Date.now() && !s.disabled[a.userId])
    const owner = s.users.find(u => u.id === agent?.userId)
    check(agent && owner && permitted(s, owner, agent).some(v => v.name === item.operation), '授权已失效', 403)
    // @module billing
    if (item.quote?.planId && ['trial.invite', 'billing.checkout', 'billing.renew', 'billing.gift', 'redeem.create'].includes(item.operation)) {
      check(s.domain.catalog?.some(plan => plan.id === item.quote!.planId && plan.enabled),
        '商品已下架或变更，请重新提交', 409)
    }
    // @end
    const started=Date.now()
    const result = run(s, actionContext(s, env, owner, agent), item.operation, item.input)
    // @module billing
    const quote = approvalQuote(s.domain, item.operation, item.input, result)
    // 在执行事务中比较，价格、积分或币种已变化时整笔回滚，旧版无快照申请须重新发起。
    check(canonical(quote) === canonical(item.quote), '报价已变更或缺失，请拒绝旧申请后重新提交', 409)
    // @end
    let event = item.operation
    event = campaignAudit(event, result) // @only billing
    record(s, owner.id, event, agent.serviceAccountId || agent.id, undefined,{status:'approved',
      targetId:opaqueTarget(item.input,result && typeof result==='object'?result as Input:{}) ?? item.id,
      durationMs:Math.max(0,Date.now()-started)})
  }
  item.status = input.approve ? 'approved' : 'rejected'
  item.decidedAt = Date.now()
  return { status: item.status }
}
// @end

// @module billing
function campaignAudit(name: string, result: unknown) {
  if (result && typeof result === 'object' && 'trialId' in result) return name + '.' + result.trialId
  if (result && typeof result === 'object' && 'campaignId' in result) {
    const status = 'status' in result ? '.' + result.status : ''
    return name + '.' + result.campaignId + status
  }
  return name
}
// @end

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
    if (operation && !operation.write)
      await attempted('read').catch(()=>console.warn('Read audit unavailable'))
    return result
  } catch (error) {
    await attempted(error instanceof HttpError && error.status<500?'failed':'unknown').catch(()=>console.warn('Attempt audit unavailable'))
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
  if (operation && (preview || !operation.write)) return access(store, async repo => {
    const q = new Selection(repo, store)
    await q.identity(identifyActor)
    const { user, agent } = identifyActor(q.s)
    check(permitted(q.s, user, agent).includes(operation), '无权执行该操作', 403)
    authorized({user,agent})
    await q.action(user.id, name, input)
    if (!operation.write) q.s.domain = visible(q.s.domain)
    const ctx = actionContext(q.s, env, user, agent)
    const raw = run(q.s, ctx, name, input)
    let result = raw
    const history = historyKeys.find(key => name === 'my.' + key)
    if (name === 'site.health') {
      result = await siteHealth(repo, store.mode, q.now)
    } else if (history) {
      result = await historyPage(repo, history, await q.space(user.id), q.now, raw as Filter)
    // @module ai
    } else if (name === 'my.conversations' || name === 'my.conversation') {
      result = await conversationPage(repo, await q.space(user.id), user.id, raw as Filter)
    // @end
    // @module agents
    } else if (name === 'my.agents') {
      result = await search(repo, 'agent.list', { limit: historySize, ...raw as Filter, userId: user.id }, false, await q.space(user.id))
    // @end
    // @module affiliate
    } else if (name === 'affiliate.portal') {
      const counts = await repo.rows(sql`SELECT c.id, COUNT(DISTINCT s.user_id) AS signups,COUNT(o.id) AS orders,
        COUNT(DISTINCT o.user_id) AS buyers FROM affiliate_channels c
        LEFT JOIN affiliate_sources s ON s.channel_id=c.id LEFT JOIN orders o ON o.user_id=s.user_id AND o.paid_at IS NOT NULL
        WHERE c.user_id=${user.id} GROUP BY c.id`)
      result = {...raw as object, stats:Object.fromEntries(counts.map(r=>[String(r.id),{
        signups:Number(r.signups),orders:Number(r.orders),buyers:Number(r.buyers)}]))}
    } else if (name === 'affiliate.payoutExport') {
      result = await payoutExport(repo, raw as ReportInput)
    } else if (name === 'affiliate.myLines' || name === 'affiliate.lines') {
      result = await affiliateLines(repo, raw as Filter, q.now)
    // @end
    // @module billing
    } else if (name === 'billing.subscriptions' || name === 'billing.creditLedger') {
      result = await businessRegister(repo, name, raw as Filter, q.now)
    } else if (name === 'billing.signupCohorts') {
      result = await signupCohorts(repo, raw as ReportInput & { days:number }, q.now)
    } else if (name === 'billing.periodReport') {
      result = await periodReport(repo, raw as ReportInput)
    // @end
    } else if (queries.some(v => v.meta.name === name)) {
      const page = await search(repo, name, raw as Filter, user.role === 'admin' && !agent)
      result = page
      // @module billing
      if (name === 'billing.plans') {
        const { query, offset = 0, limit = 25 } = raw as Filter
        await q.catalogPage(page.items as Plan[], !page.total && !query)
        const items = catalog(q.s.domain, ctx.providers?.cnyPrices)
        result = q.s.domain.catalog ? { ...page, items } : { total: items.length, items: items.slice(offset, offset + limit) }
      }
      // @end
    }
    localizedResults(name,result,requestLanguage(req))
    return preview ? { preview: true, approval: !!agent && needsApproval(operation), result: name === 'redeem.create' ? {} : result,
      quote: approvalQuote(q.s.domain, name, input, result), // @only billing
    } : result
  }, name.startsWith('my.') ||
    name === 'billing.order' || // @only billing
    name === 'workspace.read'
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
  if (name.startsWith('affiliate.')) await ensureReferral(store, actor.user.id) // @only affiliate
  const receiptKey = await sha(canonical([actor.user.id, actor.agent?.id, key]))
  const payload = canonical([name, input])
  // 修改密码请求的指纹同样需要抗离线猜测，不能保存密码的快速摘要。
  const fingerprint = name === 'account.password' ? await derive(payload, receiptKey) : await sha(payload)
  // @module agents
  const token = (name.startsWith('serviceAccount.') ? 'tbsa_' : 'tb_') + secret()
  const digest = await sha(token)
  // @end
  if (name === 'service.test') {
    check(actor.user.role === 'admin' && actor.user.verified, '需要管理员权限', 403)
    return testService(env, input.id)
  }
  const previous = state.passwords[actor.user.id]
  const session = await sessionDigest(req)
  let password: string | undefined
  if (name === 'account.password' && !await access(store, async repo =>
    (await repo.rows(sql`SELECT 1 FROM idempotency_receipts WHERE key=${receiptKey} AND expires_at>${Date.now()}`)).length, { workspaces: [] })) {
    await verifyPassword(input.password, previous)
    password = await newPassword(input.newPassword)
  }
  return write(store, async q => {
    await q.identity(identifyActor, name === 'account.password')
    const { user, agent } = identifyActor(q.s)
    check(user.id === actor.user.id && agent?.id === actor.agent?.id, '身份已变化', 401)
    if (operation) check(permitted(q.s, user, agent).includes(operation), '授权已失效', 403)
    if (name.startsWith('role.') || [
      'approval.decide', // @only agents
      'user.update', 'delivery.retry',
    ].includes(name))
      check(user.role === 'admin' && !agent, '需要管理员权限', 403)
    if (!await q.receipt(receiptKey)) {
      await q.action(user.id, name, input)
      if (name === 'account.update') {
        const name = nameOf(input.name)
        q.repo.writes.push({ query: sql`UPDATE identity_users SET name=${name},updated_at=${aliveAt(q.repo.pg,q.now)} WHERE id=${user.id}`, expected:1 })
      }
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
    let roleChange: Input | undefined
    if (operation) {
      // @module agents
      if (agent && needsApproval(operation)) {
        // 在副本中执行校验，审批时再根据最新状态执行一次。
        const copy = structuredClone(s)
        const draft = run(copy, actionContext(copy, env, copy.users.find(v => v.id === user.id)!, agent), name, input)
        const quote = approvalQuote(copy.domain, name, input, draft) // @only billing
        const id = crypto.randomUUID()
        s.approvals.unshift({ id, agentId: agent.id, operation: name, input,
          quote, // @only billing
          createdAt: Date.now(), status: 'pending' })
        s.domain.events.push({ eventType: 'approval.pending', userId: user.id, aggregateId: id, occurredAt: s.approvals[0].createdAt,
          facts: { actorId: agent.id, actorRole: 'agent' } })
        result = { approvalId: id, status: 'pending' }
        event = 'request.' + name
      }
      // @end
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
    // @module agents
    else if (name === 'agent.create' || name === 'serviceAccount.create') {
      const service = name === 'serviceAccount.create'
      if (service) check(!agent && user.role === 'admin' && user.verified, '需要已验证的管理员会话', 403)
      const days = input.expiresInDays ?? 90
      check(typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= 365, '有效期应为 1 至 365 天')
      const scopes = input.scopes
      const allowed = service ? roleScopes().filter(scope => operations.some(o => o.name === scope.name && !o.browserOnly))
        : permitted(s, user).filter(o => !o.browserOnly)
      check(Array.isArray(scopes) && scopes.length && scopes.length <= allowed.length &&
        scopes.every(scope => allowed.some(v => v.name === scope)), '请选择有效的操作权限')
      const id = crypto.randomUUID()
      const principal = service ? {id:crypto.randomUUID(),sponsorId:user.id,name:nameOf(input.name),createdAt:Date.now()} : undefined
      if (principal) s.newServicePrincipal=principal
      s.agents.unshift({ id, digest, keyPrefix:token.slice(0,13), ...(principal && {serviceAccountId:principal.id,credentialVersion:1}), expiresAt: Date.now() + days * day, name: nameOf(input.name), userId: user.id, scopes: [...new Set(scopes)], createdAt: Date.now() })
      result = { id, token, ...(service && { credentialVersion:1 }) }
      if (service) event += '.' + id
    } else if (name === 'serviceAccount.rotate') {
      check(!agent && user.role === 'admin' && user.verified, '需要已验证的管理员会话', 403)
      const account = s.agents.find(a => a.id === input.id && a.userId === user.id && a.credentialVersion)
      check(account && !account.revokedAt && account.expiresAt > Date.now(), '服务账户不可用', 409)
      check(Number.isSafeInteger(input.credentialVersion) && input.credentialVersion === account.credentialVersion, '凭据版本已改变，请刷新', 409)
      if (!account.serviceAccountId) {
        s.newServicePrincipal={id:crypto.randomUUID(),sponsorId:account.userId,name:account.name,createdAt:Date.now()}
        account.serviceAccountId=s.newServicePrincipal.id
      }
      account.keyPrefix=token.slice(0,13); delete account.lastUsedAt
      account.digest = digest
      account.credentialVersion = account.credentialVersion! + 1
      result = { id:account.id, token, credentialVersion:account.credentialVersion }
      event += '.' + account.id
    } else if (name === 'agent.revoke') {
      const target = s.agents.find(v => v.id === input.id && (user.role === 'admin' || v.userId === user.id))
      check(target, '未找到令牌', 404)
      target.revokedAt ??= Date.now()
    } else if (name === 'approval.decide') result = decide(s, env, input, user)
    // @end
    else check(false, '操作不存在', 404)

    event = campaignAudit(event, result) // @only billing
    const r = result && typeof result==='object' ? result as Input : {}
    // Only opaque system IDs: never persist passwords, raw tokens, addresses, email or request bodies.
    const targetId=opaqueTarget(input,r)
    record(s,user.id,event,agent?.serviceAccountId || agent?.id,roleChange,{
      status:r.approvalId?'pending':r.status==='rejected'?'rejected':'succeeded',targetId,durationMs:Math.max(0,Date.now()-started)})
    // 令牌明文不进入持久化状态。重复请求仅返回令牌编号。
    const cached =
      ['agent.create','serviceAccount.create','serviceAccount.rotate'].includes(name) ? {id:s.agents[0].id,...(s.agents[0].credentialVersion && {credentialVersion:s.agents[0].credentialVersion})} : // @only agents
      result
    s.receipts.push({ key: receiptKey, hash: fingerprint, result: cached, expiresAt: Date.now() + day })
    return result
  }, { workspaces: [], queueKey: actor.user.id })
}

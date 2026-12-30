import { canUseAgents } from '../../product.ts'
import queries from './search.ts'
import { historySize } from '../../domain/model.ts'
import type { Filter } from '../../domain/query.ts'
import { search } from '../../platform/db/search.ts'
import { roleScopes } from '../../platform/roles.ts'
import { operations } from '../../domain/index.ts'
import { check, nameOf, day } from '../../platform/model.ts'
import type { PlatformCommand } from '../../platform/module.ts'
import { mcp } from './platform/mcp.ts'
import { sql } from 'drizzle-orm'
import type { ModuleStore } from '../../platform/module.ts'
const activePrincipal = sql`(credential_version IS NULL OR EXISTS (SELECT 1 FROM service_accounts p WHERE p.id=agent_tokens.service_account_id AND p.sponsor_id=agent_tokens.user_id))`
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

const create: PlatformCommand = ({ s, input, name, user, token, digest, permitted }) => {
  const service = name === 'serviceAccount.create'
  if (service) check(user.role === 'admin' && user.verified, '需要已验证的管理员会话', 403)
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
  const result = { id, token, ...(service && { credentialVersion:1 }) }
  return { result, cache:{id, ...(service && {credentialVersion:1})}, event:service ? name + '.' + id : name }
}

export default {
  commands: {
    'agent.create': create,
    'serviceAccount.create': create,
    'serviceAccount.rotate'({s, input, name, user, token, digest}) {
      check(user.role === 'admin' && user.verified, '需要已验证的管理员会话', 403)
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
      const result = { id:account.id, token, credentialVersion:account.credentialVersion }
      return { result, cache:{id:account.id, credentialVersion:account.credentialVersion}, event:name + '.' + account.id }
    },
    'agent.revoke'({s, user, input}) {
      const target = s.agents.find(v => v.id === input.id && (user.role === 'admin' || v.userId === user.id))
      check(target, '未找到令牌', 404)
      target.revokedAt ??= Date.now()
      return {result:{}}
    },
    'approval.decide'({s, user, env, input, decide}) {
      return {result:decide(s, env, input, user)}
    },
  },
  name: 'agents',
  search: queries,
  async closeAccount(q, id) {
    q.s.agents = await q.repo.list('agentTokens', sql`WHERE user_id=${id} AND revoked_at IS NULL`)
    q.s.approvals = await q.repo.list('approvals', sql`WHERE user_id=${id} AND status='pending'`)
  },
  queries: {
    async 'my.agents'({ q, raw, userId }) {
      return search(q.repo, 'agent.list', { limit: historySize, ...raw as Filter, userId }, false, await q.space(userId))
    },
  },
  async workspace(q, { id, workspace, needs, platform }) {
    if (!platform || !needs('/settings/api-keys') || !canUseAgents(q.s.users.find(u => u.id === id))) return
    q.s.agents = await q.repo.list('agentTokens', sql`WHERE workspace_id=${workspace} AND user_id=${id}
      ORDER BY created_at DESC, id DESC LIMIT ${historySize}`, sql`id,user_id,name,scopes_json,expires_at,created_at,revoked_at`)
  },
  async prepare(q, name, input, id) {
    const { s, repo } = q, item = text(input.id)
    switch (name) {
      case 'agent.revoke': s.agents = await q.owned('agentTokens', sql`WHERE id=${item}`); break
      case 'serviceAccount.rotate': {
        s.agents = await q.owned('agentTokens', sql`WHERE id=${item}`)
        // Keep already-submitted requests attributable without permitting old credentials' pending writes.
        const [{n}] = await repo.rows(sql`SELECT COUNT(*) AS n FROM approvals WHERE agent_id=${item} AND status='pending'`)
        if (Number(n)) repo.writes.push({query:sql`UPDATE approvals SET status='rejected',decided_at=${q.now} WHERE agent_id=${item} AND status='pending'`, expected:Number(n)})
        break
      }
      case 'approval.decide': {
        s.approvals = await q.owned('approvals', sql`WHERE id=${item}`)
        const approval = s.approvals[0]
        if (approval?.status !== 'pending' || input.approve !== true) break
        s.agents = await q.owned('agentTokens', sql`WHERE id=${approval.agentId} AND ${activePrincipal}`)
        const owner = s.agents[0]?.userId
        if (!owner) break
        check(await q.principal(owner), '授权已失效', 403)
        await q.roles(sql`id IN (SELECT role_id FROM user_roles WHERE user_id=${owner})`)
        await q.action(owner, approval.operation, approval.input)
        break
      }
    }
  },
  bind(s, unit) {
    unit.registerWrites('serviceAccounts', { parent: true })
    unit.append('serviceAccounts', () => s.newServicePrincipal ? [s.newServicePrincipal] : [])
    unit.save('agentTokens', () => s.agents)
    unit.save('approvals', () => s.approvals.map(item => ({
      userId:s.agents.find(a => a.id === item.agentId)?.userId, ...item,
    })))
  },
  summary: [
    sql`(SELECT COUNT(*) FROM approvals WHERE status='pending') AS approvals`,
  ],
  async route({ path, req }) {
    if (path === '/api/mcp' && req.method !== 'POST') return new Response(null, {status:405,headers:{allow:'POST'}})
    if (path === '/api/agents/SKILL.md' && req.method === 'GET')
      return new Response((await import('./platform/mcp-guide.mjs')).skill, {headers:{'content-type':'text/markdown; charset=utf-8'}})
  },
  async post({path, store, env, req}, input) {
    if (path === '/api/mcp') return mcp(store, env, req, input)
  },
} satisfies ModuleStore

import { delegable, operations, type User } from '../domain/index.ts'
import { product } from '../product.ts'
import { available } from './features.ts'
import { check, nameOf, sandbox, type Agent, type Input, type Settings, type SelectedRecords } from './model.ts'

export type RoleGroup = {
  id: string
  name: string
  scopes: string[]
  memberIds: string[]
  revision: number
  createdAt: number
  updatedAt: number
}

function canDelegate(name: string) {
  return available(name) && !(product.lifetime && ['billing.creditLedger', 'billing.subscriptions'].includes(name))
}

export function roleScopes() {
  return operations.filter(o => o.role === 'admin' && delegable.has(o.name) && canDelegate(o.name))
    .map(({ name, description }) => ({ name, description }))
}

function combined(s: SelectedRecords, id: string) {
  const names = new Set<string>()
  for (const role of s.roles) {
    if (role.memberIds.includes(id)) for (const name of role.scopes) if (delegable.has(name)) names.add(name)
  }
  return names
}

export function permissions(s: SelectedRecords, user: User | null, agent?: Agent) {
  if (!user || s.disabled[user.id]) return []
  const names = user.role === 'admin' ? roleScopes().map(o => o.name) : Array.from(combined(s, user.id))
  return names.filter(name => canDelegate(name) && (!agent || agent.scopes.includes(name)))
}

export function revokeMemberships(s: SelectedRecords, userId: string) {
  for (const role of s.roles) {
    if (!role.memberIds.includes(userId)) continue
    role.memberIds = role.memberIds.filter(id => id !== userId)
    role.revision++
    role.updatedAt = Date.now()
  }
}

// 已存在的令牌只保留授权变更前后共同拥有的权限。重新授权不能复活旧请求。
function narrow(s: SelectedRecords, id: string, previous: Set<string>, now: number) {
  const current = combined(s, id)
  const allowed = (name: string) => !delegable.has(name) || (previous.has(name) && current.has(name))
  const agents = new Set<string>()
  for (const agent of s.agents) {
    if (agent.userId !== id) continue
    agents.add(agent.id)
    agent.scopes = agent.scopes.filter(allowed)
    if (agent.scopes.length === 0) agent.revokedAt ??= now
  }
  for (const pending of s.approvals) {
    if (pending.status !== 'pending' || !agents.has(pending.agentId) || allowed(pending.operation)) continue
    pending.status = 'rejected'
    pending.decidedAt = now
  }
}

function validateScopes(input: unknown, allowed: Set<string>) {
  check(Array.isArray(input) && input.length > 0 && input.length <= allowed.size &&
    input.every(name => typeof name === 'string' && allowed.has(name)) && new Set(input).size === input.length,
    '请选择有效且不重复的运营权限')
  return [...input] as string[]
}

export function changeRole(s: SelectedRecords, env: Settings, actor: User, action: string, input: Input) {
  check(actor.role === 'admin' && (actor.verified || sandbox(env)), '需要管理员权限', 403)
  const ceiling = new Set(permissions(s, actor))
  const saving = action === 'role.save', assigning = action === 'role.assign'
  check(saving || assigning || action === 'role.revoke', '未找到权限组操作', 404)
  const fields = ['id', 'revision', ...(saving ? ['name', 'scopes'] : assigning ? ['userId', 'assigned'] : [])]
  check(Object.keys(input).every(k => fields.includes(k)), '包含未声明的参数')
  const now = Date.now()
  const existing = s.roles.find(r => r.id === input.id)
  if (saving && input.id === undefined) check(input.revision === undefined, '新建权限组不应指定版本')
  else {
    check(existing, '权限组不存在', 404)
    check(existing.revision === input.revision, '权限组已变化，请刷新后再试', 409)
  }
  const role = existing ?? { id: crypto.randomUUID(), name: '', memberIds: [], scopes: [], createdAt: now,
    updatedAt: now, revision: 0 } as RoleGroup
  const affected = assigning ? [String(input.userId)] : role.memberIds
  const before = new Map(affected.map(id => [id, combined(s, id)]))
  const previous = [...role.scopes]
  if (saving) {
    const name = nameOf(input.name)
    check(!s.roles.some(r => r.id !== role.id && r.name.toLowerCase() === name.toLowerCase()), '权限组名称已存在', 409)
    role.scopes = validateScopes(input.scopes, ceiling)
    role.name = name
    if (!existing) s.roles.unshift(role)
  } else if (assigning) {
    const target = s.users.find(u => u.id === input.userId)
    check(target, '未找到用户', 404)
    check(typeof input.assigned === 'boolean', '请指定分配或移除')
    check(target.id !== actor.id && target.role === 'user', '只能分配给普通用户', 403)
    if (input.assigned) {
      // A paused module, obsolete scope or disabled actor cannot grant dormant access to new members.
      validateScopes(role.scopes, ceiling)
      check(!s.disabled[target.id] && (target.verified || sandbox(env)), '请选择已验证且未停用的用户', 409)
      check(!role.memberIds.includes(target.id), '用户已在该组中', 409)
      role.memberIds.push(target.id)
    } else {
      check(role.memberIds.includes(target.id), '用户不在该组中', 409)
      role.memberIds = role.memberIds.filter(id => id !== target.id)
    }
  } else {
    s.roles = s.roles.filter(r => r.id !== role.id)
  }
  role.updatedAt = now
  role.revision++
  for (const [id, scopes] of before) narrow(s, id, scopes, now)
  return {
    id: role.id, revision: role.revision,
    change: assigning ? { userId: input.userId, assigned: input.assigned } :
      { previous, scopes: saving ? role.scopes : [], memberCount: affected.length },
  }
}

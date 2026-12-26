import { configuredOrigin } from '../../contracts/site-origin.ts'
import { sql } from 'drizzle-orm'
import { readOnly, type Repo } from '../db/repo.ts'
import { Selection, read, write } from '../db/select.ts'
import { sessionDigest, sessionUser, verifyPassword, newPassword } from '../auth.ts'
import { check, cookie, cookieValue, day, record, sandbox, secret, sha, throttle, type Input, type Settings } from '../model.ts'
import { HttpError, type RelationalDb } from '../storage.ts'

export function policy(env: Settings) {
  check(!env.TENON_REGISTRATION || env.TENON_REGISTRATION==='open' || env.TENON_REGISTRATION==='invite','注册策略配置无效',503)
  return env.TENON_REGISTRATION === 'invite' ? 'invite' : 'open'
}
const live = sql`revoked_at IS NULL AND used_count < max_uses`
const usable = sql`${live} AND disabled_at IS NULL`
const inviteCookie = 'tenon_enrollment'
export function invitation(req: Request, supplied?: unknown) {
  const token = supplied === undefined ? cookieValue(req, inviteCookie) : supplied
  return typeof token === 'string' && /^[A-Za-z0-9_-]{24,128}$/.test(token) ? token : ''
}
export function clearInvite(req: Request, headers: Headers) { headers.append('set-cookie', cookie(req, inviteCookie, '', 0)) }

export class InviteDenied extends HttpError {
  constructor(message: string) { super(403, message) }
}
function invitationCheck(value:unknown,message:string):asserts value {
  if (!value) throw new InviteDenied(message)
}

export async function requireInvite(repo: Repo, env: Settings, token: string, email?: string, consume = false) {
  if (policy(env) === 'open') return
  invitationCheck(token, '需要当前有效的邀请码')
  const digest = await sha(token)
  if (env.TENON_BOOTSTRAP_INVITE && token.length >= 32 && digest === await sha(env.TENON_BOOTSTRAP_INVITE)) {
    const [existing] = await repo.rows(sql`SELECT 1 FROM users WHERE provisioned_at IS NOT NULL LIMIT 1`)
    invitationCheck(!existing && (!email || email === env.ADMIN_EMAIL?.trim().toLowerCase()), '邀请码无效或已使用')
    repo.window?.guard(sql`NOT EXISTS(SELECT 1 FROM users WHERE provisioned_at IS NOT NULL)`)
    return
  }
  const now = Date.now()
  const [found] = await repo.rows(sql`SELECT id FROM identity_invitations WHERE digest=${digest} AND expires_at>${now} AND ${usable} ${consume && repo.pg ? sql`FOR UPDATE` : sql``}`)
  invitationCheck(found, '邀请码无效、已过期或已使用')
  if (consume) repo.writes.push({ query: sql`UPDATE identity_invitations SET used_at=${now}, used_count=used_count+1 WHERE id=${found.id} AND expires_at>${now} AND ${usable}`, expected: 1 })
}

export async function stageInvite(store: RelationalDb, env: Settings, req: Request, input: Input) {
  const token = invitation(req, input.invite)
  check(token, '请输入有效的邀请码', 400)
  await readOnly(store, r => requireInvite(r, env, token), { workspaces: [] })
  return Response.json({ ok: true }, { headers: { 'set-cookie': cookie(req, inviteCookie, token, 600) } })
}

export async function adminInvitations(store: RelationalDb, req: Request, action: 'list' | 'issue' | 'revoke' | 'state', input: Input = {}) {
  check(!req.headers.has('authorization'), '需要管理员会话', 403)
  const session = await sessionDigest(req)
  const id = String(input.id ?? '')
  const { days, count = 1, maxUses = 1, enabled } = input
  function int(value: unknown, limit: number): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= limit
  }
  const batch: { id:string; invite:string; digest:string }[] = []
  if (action === 'issue') {
    check(int(days,30), '有效期应为 1 至 30 天')
    check(int(count,25), '每批邀请码数量应为 1 至 25 个')
    check(int(maxUses,100), '单码使用次数应为 1 至 100 次')
    for (let i=0;i<count;i++) {
      const invite=secret()
      batch.push({id:crypto.randomUUID(), invite, digest:await sha(invite)})
    }
  }
  if (action === 'state' || action === 'revoke')
    check(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id), '邀请码编号无效')
  if (action === 'state') check(typeof enabled === 'boolean','请选择启用或暂停')
  async function authorize(q: Selection) {
    await q.identity({ session })
    const user = sessionUser(q.s, session)
    check(user?.role === 'admin' && user.verified, '需要已验证的站点管理员', 403)
    return user
  }
  if (action === 'list') {
    return readOnly(store, async repo => {
      await authorize(new Selection(repo, store))
      const rows = await repo.list<Record<string, unknown>>('identityInvitations', sql`ORDER BY created_at DESC,id LIMIT 100`,
        sql`id,created_at,expires_at,used_at,revoked_at,disabled_at,max_uses,used_count,COUNT(*) OVER () AS total`)
      return { items: rows.map(({total, ...item}) => item), total: Number(rows[0]?.total ?? 0) }
    }, { global:true })
  }
  const expiresAt = Date.now() + Number(days ?? 1) * day
  return write(store, async q => {
    const user = await authorize(q)
    if (action === 'issue') {
      for (const {id,digest} of batch) q.repo.writes.push({
        query:sql`INSERT INTO identity_invitations (id,digest,created_by,created_at,expires_at,max_uses)
          VALUES (${id},${digest},${user.id},${q.now},${expiresAt},${maxUses})`,expected:1,
      })
    } else {
      const condition = sql`id=${id} AND ${live} AND expires_at>${q.now}`
      const [active] = await q.repo.rows(sql`SELECT disabled_at FROM identity_invitations WHERE ${condition}
        ${q.repo.pg ? sql`FOR UPDATE` : sql``}`)
      check(active, '此邀请码已失效', 409)
      if (action === 'revoke') {
        q.repo.writes.push({query:sql`UPDATE identity_invitations SET revoked_at=${q.now} WHERE ${condition}`,expected:1})
      } else {
        check((active.disabled_at != null) === enabled,'邀请码状态已变化，请刷新',409)
        const before = enabled ? sql`disabled_at IS NOT NULL` : sql`disabled_at IS NULL`
        q.repo.writes.push({query:sql`UPDATE identity_invitations SET disabled_at=${enabled ? null : q.now}
          WHERE ${condition} AND ${before}`,expected:1})
      }
    }
  }, s => {
    const user = sessionUser(s, session)!
    record(s, user.id, 'auth.invitation.' + action, undefined, action === 'issue' ?
      { invitationIds:batch.map(i=>i.id), maxUses } : { invitationId:id, ...(action==='state' && {enabled}) })
    if (action !== 'issue') return { ok:true }
    const items=batch.map(({id,invite})=>({id,invite,expiresAt}))
    // The original single-code response remains accepted by older clients.
    return { ...items.length===1 ? items[0] : {}, items }
  }, { workspaces: [] })
}

export function enabledOneTap(env: Settings) {
  return !sandbox(env) && env.GOOGLE_ONE_TAP === 'true' && configuredOrigin(env)?.startsWith('https://') && env.GOOGLE_CLIENT_SECRET ? env.GOOGLE_CLIENT_ID : undefined
}
const challengeCookie = 'tenon_google_challenge'
export async function oneTapChallenge(store: RelationalDb, env: Settings, req: Request) {
  check(enabledOneTap(env), '此登录方式未启用', 404)
  const browser = secret(), nonce = secret(), key = await sha(browser), hash = await sha(nonce)
  const now = Date.now()
  await store.atomic([{query: sql`INSERT INTO identity_challenges(id,nonce_hash,expires_at) VALUES(${key},${hash},${now+300_000})`, expected:1}])
  return Response.json({ nonce }, { headers: { 'set-cookie': cookie(req, challengeCookie, browser, 300) } })
}

export async function consumeChallenge(store: RelationalDb, req: Request, token: unknown) {
  const browser = cookieValue(req, challengeCookie)
  check(browser && typeof token === 'string' && token.length < 16000, '登录验证已失效', 401)
  // This reads an untrusted nonce solely to consume the browser challenge.
  // Only the upstream Better Auth Google plugin establishes identity from the signed token.
  let nonce: unknown
  try { nonce = JSON.parse(atob(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/'))).nonce } catch { /* reject */ }
  check(typeof nonce === 'string' && /^[a-f0-9]{64}$/.test(nonce), '登录验证已失效', 401)
  const key = await sha(browser), value = await sha(nonce), now = Date.now()
  const match=sql`id=${key} AND nonce_hash=${value} AND expires_at>${now}`
  try { await store.atomic([{query:sql`DELETE FROM identity_challenges WHERE ${match}`,expected:1}]) }
  catch (error) {
    if (error instanceof Error && 'status' in error && error.status===409) check(false,'登录验证已失效',401)
    throw error
  }
}
export async function adminPassword(store: RelationalDb, _env:Settings, req: Request, input: Input) {
  const session = await sessionDigest(req)
  const id = String(input.userId ?? '')
  check(!req.headers.has('authorization') && id.length === 36, '需要管理员会话与有效用户编号',403)
  const previous = await read(store, async q => {
    await q.identity({session},true)
    await q.users(sql`WHERE id=${id}`,true)
  }, {workspaces:[]})
  const actor = sessionUser(previous,session), target=previous.users.find(u=>u.id===id)
  check(actor?.verified && actor.role==='admin' && actor.id!==id && target?.role==='user' && !previous.disabled[id], '无权修改该账户',403)
  check(previous.credentialIds[id] && previous.passwords[actor.id], '只支持已设置密码的账户',400)
  await throttle(store,'admin-password:'+actor.id,5,600000)
  await verifyPassword(input.password,previous.passwords[actor.id])
  const replacement=await newPassword(input.newPassword)
  await write(store,async q=>{
    await q.identity({session},true)
    await q.users(sql`WHERE id=${id}`,true)
    await q.security(id)
    q.s.approvals=await q.repo.list('approvals',sql`WHERE status='pending' AND agent_id IN (SELECT id FROM agent_tokens WHERE user_id=${id})`)
  }, s=>{
    const owner=sessionUser(s,session), user=s.users.find(u=>u.id===id)
    check(owner?.id===actor.id && owner.role==='admin' && owner.verified && s.passwords[owner.id]===previous.passwords[actor.id] &&
      user?.role==='user' && !s.disabled[id] && s.passwords[id]===previous.passwords[id] && s.credentialIds[id]===previous.credentialIds[id],
      '权限或账户已变化，请重试',409)
    s.passwords[id]=replacement
    s.sessions=s.sessions.filter(v=>v.userId!==id);s.codes=s.codes.filter(v=>v.userId!==id)
    for(const a of s.agents) if(a.userId===id) a.revokedAt ??= Date.now()
    for(const p of s.approvals) {p.status='rejected';p.decidedAt=Date.now()}
    record(s,actor.id,'auth.admin.password',undefined,{targetUserId:id})
  },{workspaces:[]})
  return {ok:true}
}

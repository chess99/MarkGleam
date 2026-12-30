import { moduleStores } from './modules.ts'
import { discardObject, type FileStores } from './media-files.ts'
import { aliveAt, sessionId } from './identity/session.ts'
import { sign } from './identity/bridge.ts'
import { adminInvitations, adminPassword, oneTapChallenge, stageInvite } from './identity/control.ts'
import { read, write } from './db/select.ts'
import { sql } from 'drizzle-orm'
import { enabled, product } from '../product.ts'
import { check, context, record, run, sandbox, secret, sha, throttle, type Input, type Settings, type SelectedRecords } from './model.ts'
import type { RelationalDb } from './storage.ts'
export { derive, newPassword, verifyPassword } from './password-codec.ts'
import { newPassword, verifyPassword } from './password-codec.ts'
import { requestLanguage, type Language } from './request-locale.ts'
import { readPresentation } from './site-presentation.ts'
import { accountMail, mailTemplate, sendMail } from './account-mail.ts'
import type { User } from '../domain/index.ts'

import type { Intake } from './acquisition.ts'

export function emailOf(value: unknown) {
  check(typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()), '请填写有效邮箱')
  return value.trim().toLowerCase()
}

export function sessionUser(s: SelectedRecords, digest: string) {
  const session = s.sessions.find(v => v.digest === digest && v.expiresAt > Date.now())
  if (session && s.disabled[session.userId]) return null
  return s.users.find(v => v.id === session?.userId) ?? null
}

export const sessionDigest = sessionId
export function grantRole(user: User, env: Settings) {
  if (user.verified && user.email === env.ADMIN_EMAIL?.trim().toLowerCase()) user.role = 'admin'
}
export function signup(s: SelectedRecords, env: Settings, email: string, name: string, verified: boolean, acquired: Intake, userId: string, createdAt: number) {
  check(!s.users.some(v => v.email === email), '邮箱已注册', 409)
  const user: User = {
    id: userId, name, email, createdAt, verified,
    role: sandbox(env) && !s.ownerId ? 'admin' : 'user',
  }
  grantRole(user, env)
  s.users.push(user)
  const ref = !acquired.refUntil || acquired.refUntil > user.createdAt ? acquired.ref : undefined
  run(s, context(s, env, user), 'system.signup', { ref: enabled('affiliate') ? ref : undefined })
  if (acquired.origin && acquired.originUntil && acquired.originUntil > user.createdAt)
    s.signupOrigin = { ...acquired.origin, id:user.id, createdAt:user.createdAt }
  record(s, user.id, 'auth.register')
  s.domain.events.push({ eventType: 'auth.register', userId: user.id, aggregateId: user.id, occurredAt: user.createdAt })
  return user
}
export async function deliver(store: RelationalDb, env: Settings, purpose: 'reset' | 'verify', user: User, password?: string, lang:Language='en') {
  const mail = accountMail(env)
  if (mail.mode === 'unavailable') return {}
  const token = secret()
  const digest = await sha(token)
  const staged = await sha(secret())
  const expiresAt = Date.now() + 30 * 60_000
  const load = async (q: import('./db/select.ts').Selection) => {
    await q.users(sql`WHERE id=${user.id}`, true)
    q.s.codes = await q.repo.list('verificationCodes', sql`WHERE user_id=${user.id} AND purpose=${purpose}`)
  }
  // 先占位，原始链接不能消费占位摘要。成功消费旧链接会在同一事务中删除占位。
  const prior = await write(store, load, s => {
    check(!s.disabled[user.id], '账户已停用', 403)
    check(password === s.passwords[user.id] && (purpose !== 'verify' || !s.users[0]?.verified), '账户信息已变化，请重试', 409)
    s.codes = s.codes.filter(v => v.expiresAt > Date.now())
    const prior = s.codes.map(v => v.digest)
    if (mail.mode === 'sandbox') s.codes = []
    s.codes.push({ purpose, digest: mail.mode === 'sandbox' ? digest : staged, userId: user.id, expiresAt })
    return prior
  }, { workspaces: [] })
  const path = (lang==='zh'?'/zh':'') + (purpose === 'verify' ? '/verify-email' : '/reset-password') + '?token=' + token
  if (mail.mode === 'sandbox') return { previewUrl: path }
  let accepted = false
  try {
    const brand = await readPresentation(store)
    accepted = await sendMail(mail,user.email,mailTemplate(brand,lang,purpose,new URL(path,mail.origin)))
    if (!accepted) console.error('Account email was not accepted')
  } catch { console.error('邮件服务不可用') }
  const active = await write(store, load, s => {
    const pending = s.codes.find(v => v.digest === staged)
    if (!pending) return false
    s.codes = s.codes.filter(v => v.digest !== staged)
    if (!accepted || pending.expiresAt <= Date.now() || s.disabled[user.id] || password !== s.passwords[user.id] ||
        (purpose === 'verify' && s.users[0]?.verified)) return false
    // 只替换签发时已存在的链接；绝不覆盖稍后开始的邮件请求。
    s.codes = s.codes.filter(v => !prior.includes(v.digest))
    s.codes.push({ purpose, digest, userId: user.id, expiresAt })
    return true
  }, { workspaces: [] })
  if (purpose === 'verify' && !active) return { mailAccepted: false }
  return {}
}

export async function auth(store: RelationalDb, env: Settings, req: Request, name: string, input: Input, files: FileStores) {
  if (name === 'invitation') return stageInvite(store,env,req,input)
  if (name === 'one-tap/challenge') return oneTapChallenge(store,env,req)
  if (name === 'admin/invitations' || name === 'admin/invitations/revoke' || name === 'admin/invitations/state')
    return Response.json(await adminInvitations(store,req,name.endsWith('/revoke')?'revoke':name.endsWith('/state')?'state':'issue',input))
  if (name === 'admin/password') return Response.json(await adminPassword(store,env,req,input))
  if (name === 'otp/send' || name === 'otp/verify') return sign(store,env,req,name,input)
  if (name === 'delete' && product.selfServiceDeletion) return closePersonalAccount(store,env,req,input,files)
  if (name === 'register' || name === 'login' || name === 'logout' || name === 'one-tap') return sign(store,env,req,name,input)
  if (name === 'forgot') {
    const email=emailOf(input.email)
    await throttle(store,'email:forgot:'+email,4,600000)
    const s=await read(store,q=>q.account(email),{workspaces:[]})
    const user=s.users.find(u=>u.email===email)
    let preview={}
    if(user && !s.disabled[user.id]) try { preview=await deliver(store,env,'reset',user,s.passwords[user.id],requestLanguage(req)) }
    catch { console.error('无法签发密码找回链接') }
    return Response.json({ok:true,...preview})
  }
  const session = await sessionDigest(req)
  if (name === 'resend') {
    const s = await read(store, q => q.identity({ session }, true), { workspaces: [] })
    const user = sessionUser(s, session)
    check(user, '请先登录', 401)
    check(!user.verified, '邮箱已验证')
    await throttle(store, 'resend:' + user.id, 4, 600_000)
    return Response.json({ ok: true, ...await deliver(store, env, 'verify', user, s.passwords[user.id],requestLanguage(req)) })
  }
  check(name === 'reset' || name === 'verify', '接口不存在', 404)
  check(typeof input.token === 'string', '缺少令牌')
  const digest = await sha(input.token)
  const password = name === 'reset' ? await newPassword(input.password) : undefined
  await write(store, async q => {
    const [link] = await q.owned<{ userId: string }>('verificationCodes',
      sql`WHERE digest=${digest} AND purpose=${name} AND expires_at>${q.now}`)
    if (link) {
      const id = link.userId
      check(await q.principal(id, true), '链接无效或已过期')
      await q.security(id)
      if (password && !q.s.credentialIds[id]) {
        // Only a valid single-use mailbox recovery can introduce the first local password.
        // Keep the native credential and the consumed link in the same business transaction.
        const now=aliveAt(q.repo.pg,q.now)
        q.repo.writes.push({query:sql`INSERT INTO identity_accounts(id,user_id,account_id,provider_id,password,created_at,updated_at)
          SELECT ${crypto.randomUUID()},${id},${id},'credential',${password},${now},${now} WHERE NOT EXISTS
          (SELECT 1 FROM identity_accounts WHERE user_id=${id} AND provider_id='credential')`,expected:1})
      }
      if (password) q.s.approvals=await q.repo.list('approvals',sql`WHERE status='pending' AND agent_id IN (SELECT id FROM agent_tokens WHERE user_id=${id} AND service_account_id IS NULL)`)
      q.repo.writes.push({ query:sql`UPDATE users SET verified_at=${q.now} WHERE id=${id}`,expected:1 })
    }
  }, s => {
    const code = s.codes.find(v => v.digest === digest && v.purpose === name && v.expiresAt > Date.now() && !s.disabled[v.userId])
    check(code, '链接无效或已过期')
    const user = s.users.find(v => v.id === code.userId)!
    if (password) {
      if(s.credentialIds[user.id]) s.passwords[user.id] = password
      for(const a of s.approvals){a.status='rejected';a.decidedAt=Date.now()}
      s.sessions = s.sessions.filter(v => v.userId !== user.id)
      for (const agent of s.agents) if (agent.userId === user.id && !agent.serviceAccountId) agent.revokedAt ??= Date.now()
    } else if (user.email === env.ADMIN_EMAIL?.trim().toLowerCase()) {
      check(sessionUser(s, session)?.id === user.id, '请先登录管理员账户或重置密码', 403)
    }
    s.codes = s.codes.filter(v => v.userId !== user.id)
    user.verified = true
    grantRole(user, env)
    record(s, user.id, 'auth.' + name)
  }, { workspaces: [] })
  return Response.json({ ok: true })
}

// 保留独立的匿名账务主体，释放邮箱并销毁登录身份。操作与未结订单检查共享工作区锁。
async function closePersonalAccount(store: RelationalDb, env: Settings, req: Request, input: Input, files: FileStores) {
  const session = await sessionDigest(req)
  const email = emailOf(input.email)
  const deletedPresetAssets: string[] = []
  const avatar = await write(store, async q => {
    await q.identity({session})
    const user = sessionUser(q.s,session)
    check(user && user.email === email, '请核对当前账号邮箱', 403)
    check(user.role === 'user' && !q.s.roles.length && email !== env.ADMIN_EMAIL?.trim().toLowerCase(),
      '请先移交管理权限', 409)
    const id = user.id, space = await q.space(id)
    const [fresh] = await q.repo.rows(sql`SELECT 1 FROM identity_sessions WHERE id=${session} AND user_id=${id}
      AND created_at>=${aliveAt(q.repo.pg,q.now-15*60000)}`)
    check(fresh, '请重新登录后再删除账户', 401)
    const assets = await q.repo.rows(sql`SELECT id FROM preset_assets WHERE user_id=${id}`)
    deletedPresetAssets.length = 0
    for (const row of assets) deletedPresetAssets.push(String(row.id))
    for (const module of moduleStores) await module.closeAccount?.(q, id, space)
    q.s.codes = await q.repo.list('verificationCodes', sql`WHERE user_id=${id}`)
    // 部分部署的外键未声明级联删除。子记录按实际行数核对并与身份一并提交。
    for (const table of ['identity_sessions','identity_accounts']) {
      const name = sql.identifier(table)
      const [row] = await q.repo.rows(sql`SELECT COUNT(*) AS n FROM ${name} WHERE user_id=${id}`)
      if (Number(row.n)) q.repo.writes.push({query:sql`DELETE FROM ${name} WHERE user_id=${id}`,expected:Number(row.n)})
    }
    q.repo.writes.push(
      {query:sql`UPDATE users SET verified_at=NULL,image=NULL,avatar_size=NULL,avatar_digest=NULL WHERE id=${id} AND email=${email}`,expected:1},
      {query:sql`UPDATE workspaces SET name='Deleted account' WHERE id=${space} AND owner_user_id=${id}`,expected:1},
    )
  },s=>{
    const user = s.users[0]
    user.email = crypto.randomUUID()+'@deleted.invalid'
    user.name = 'Deleted account'
    user.verified = false
    const prior = user.avatarId
    delete user.avatarId
    s.disabled[user.id] = Date.now()
    s.codes = []
    for (const token of s.agents) token.revokedAt = Date.now()
    for (const approval of s.approvals) {
      approval.status = 'rejected'
      approval.decidedAt = Date.now()
    }
    record(s,user.id,'auth.deleted')
    return prior
  },{workspaces:[]})
  if (avatar) await discardObject(files.avatars, avatar)
  for (const assetId of deletedPresetAssets) await discardObject(files.presets, assetId)
  return Response.json({ok:true})
}

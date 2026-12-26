import { identityDatabase } from './transaction.ts'
import { appReturn, authReturn, loginFailure, type OAuthIssue } from '../../auth-return.ts'
import { localized, isChinese } from '../../locale.ts'
import { configuredOrigin } from '../../contracts/site-origin.ts'
import { requestLanguage } from '../request-locale.ts'
import { sql } from 'drizzle-orm'
import { APIError } from 'better-auth/api'
import { intake, clearIntake } from '../acquisition.ts'
import { access, readOnly } from '../db/repo.ts'
import { read, write } from '../db/select.ts'
import { emailChallenge, issuedLoginCode, otpLimitId } from './otp.ts'
import { emailOf, grantRole, signup, deliver } from '../auth.ts'
import { check, cookie, cookieValue, nameOf, record, sandbox, secret, throttle, type Input, type Settings } from '../model.ts'
import { HttpError, type RelationalDb } from '../storage.ts'
import { identityService, type EmailChallenge } from './config.ts'
import { clearInvite, consumeChallenge, enabledOneTap, invitation, InviteDenied, requireInvite } from './control.ts'
import { sessionLookup } from './session.ts'

// 只读验签实例不承载邀请、用户创建或会话写入钩子，按数据库连接与站点来源复用。
const readers = new WeakMap<object, { origin: string; secret: string; client: ReturnType<typeof identityService> }>()
const sandboxKeys = new WeakMap<object, Promise<string>>()

async function signingKey(store: RelationalDb, env: Settings, request: Request) {
  if (env.BETTER_AUTH_SECRET) { check(env.BETTER_AUTH_SECRET.length >= 32, '身份服务密钥配置不完整', 503); return env.BETTER_AUTH_SECRET }
  check(sandbox(env) && store.mode === 'sandbox' && ['127.0.0.1','localhost','[::1]'].includes(new URL(request.url).hostname), '请配置身份服务密钥', 503)
  const k = 'identity:sandbox-key'
  if (!sandboxKeys.has(store.atomic)) {
    const result = access(store, async r => {
      const [row] = await r.rows(sql`SELECT value_json FROM app_config WHERE key=${k}`)
      if (row) return String(JSON.parse(String(row.value_json)))
      await r.window?.global()
      const value = secret()
      r.writes.push({ query:sql`INSERT INTO app_config(key,value_json,updated_at) VALUES(${k},${JSON.stringify(value)},${Date.now()}) ON CONFLICT(key) DO NOTHING`,expected:1 })
      return value
    }, { workspaces: [], queueKey:k }).catch(error => { sandboxKeys.delete(store.atomic); throw error })
    sandboxKeys.set(store.atomic,result)
  }
  return (await sandboxKeys.get(store.atomic))!
}

export function installLookup(store: RelationalDb, env: Settings, request: Request) {
  sessionLookup(request, async () => {
    if (!request.headers.get('cookie')?.includes('better-auth.session_token')) return ''
    const origin = sandbox(env) ? new URL(request.url).origin : configuredOrigin(env)
    check(origin, '请配置身份服务站点地址', 503)
    const key = await signingKey(store, env, request)
    let reader = readers.get(store.atomic)
    if (!reader || reader.origin !== origin || reader.secret !== key) {
      const reject = async () => { throw new Error('只读会话处理器禁止创建身份') }
      const client = identityService({ database: store.orm, dialect:store.kind === 'postgres' ? 'pg' : 'sqlite',
        origin, secret:key, beforeUser:reject, beforeSession:reject })
      readers.set(store.atomic, reader = {origin, secret:key, client})
    }
    const auth = reader.client
    const state = await auth.api.getSession({headers:request.headers,query:{ disableCookieCache:true, disableRefresh:true }})
    return state?.session.id || ''
  })
}

async function service(store: RelationalDb, env: Settings, req: Request, input: Input = {}, emailOtp?: EmailChallenge) {
  const origin = (sandbox(env) ? new URL(req.url).origin : configuredOrigin(env))
  check(origin, '请配置身份服务站点地址', 503)
  const key = await signingKey(store,env,req)
  const adapter = identityDatabase(store)
  const token = invitation(req,input.invite)
  // 由本次请求的开户钩子记录拒绝原因。认证库会将不同失败统一转换为 OAuth 跳转。
  let issue: OAuthIssue | undefined
  let provisional:string | undefined
  const auth = identityService({ database:adapter.database, transaction:adapter.transaction, dialect:store.kind === 'postgres' ? 'pg':'sqlite', origin, secret:key,
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? {clientId:env.GOOGLE_CLIENT_ID,clientSecret:env.GOOGLE_CLIENT_SECRET,oneTap:!!enabledOneTap(env)} : undefined,
    github: env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? {clientId:env.GITHUB_CLIENT_ID,clientSecret:env.GITHUB_CLIENT_SECRET} : undefined,
    emailOtp,
    beforeUser: async (email,verified) => {
      const path = new URL(req.url).pathname
      if ((path === '/api/auth/one-tap' || path.startsWith('/api/identity/callback/')) && !verified) {
        issue = 'email_unverified'
        throw new APIError('FORBIDDEN',{code:issue,message:'身份提供方未验证此邮箱'})
      }
      try { await readOnly(adapter.current(), async repo => {
        check(!emailOtp?.userId, '登录权限已变更', 403)
        const existing = await repo.rows(sql`SELECT 1 FROM users WHERE email=${email}`)
        check(!existing.length,'账户已存在，请使用现有登录方式',409)
        await requireInvite(repo,env,token,email)
      }, {workspaces:[]}) } catch (error) {
        if (error instanceof InviteDenied) {
          issue = 'invitation_required'
          throw new APIError('FORBIDDEN',{code:issue,message:error.message})
        }
        if (error instanceof HttpError) throw new APIError(error.status===409?'CONFLICT':'FORBIDDEN',{message:error.message})
        throw error
      }
    },
    userIdGenerated: id => { provisional = id },
    afterSession: async (userId, sessionId) => {
      await access(adapter.current(), async r=>{
        const [w]=await r.rows(sql`SELECT id,version FROM workspaces WHERE owner_user_id=${userId} AND kind='personal'`)
        check(w,'账户工作区不可用',409)
        r.window?.observe(String(w.id),Number(w.version))
        const surplus = await r.rows(sql`SELECT id FROM identity_sessions WHERE user_id=${userId}
          ORDER BY CASE WHEN id=${sessionId} THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 100 OFFSET 10`)
        if (surplus.length) r.writes.push({query:sql`DELETE FROM identity_sessions WHERE user_id=${userId} AND id IN (${sql.join(surplus.map(s=>sql`${s.id}`),sql`, `)})`,expected:surplus.length})
      },{workspaces:[],queueKey:'identity:'+userId})
    },
    beforeSession: async id => {
      const store = adapter.current()
      try {
        const [identity] = await readOnly(store,r=>r.rows(sql`SELECT id,email,name,verified,verified_at,created_at FROM users WHERE id=${id}`),{workspaces:[]})
        check(identity,'认证账户不存在',401)
        check(!emailOtp?.userId || emailOtp.userId === id, '登录权限已变更', 403)
        const acquired = await intake(store,req,input.ref)
        const email = String(identity.email), verified = !!identity.verified
        const claim = verified && identity.verified_at == null
        await write(store,async q=>{
          await q.account(email,true,true,acquired.ref)
          if (!q.s.users.length) {
            await requireInvite(q.repo,env,token,email,true)
            q.provision = id
          } else if (claim) {
            check(emailOtp, '登录权限已变更', 403)
            q.repo.writes.push({ query: sql`UPDATE users SET verified_at=${q.now} WHERE id=${id} AND verified_at IS NULL`, expected: 1 })
            // Better Auth 已清理未证明邮箱归属时建立的密码、第三方关联与会话。
            // 一并撤回本站自己的验证链接、令牌与审批，不能让旧凭据继承新权限。
            await q.security(id)
            q.s.approvals=await q.repo.list('approvals',sql`WHERE status='pending' AND agent_id IN (SELECT id FROM agent_tokens WHERE user_id=${id} AND service_account_id IS NULL)`)
          }
        }, s=>{
          let u = s.users[0]
          if (!u) u = signup(s,env,email,nameOf(identity.name),verified,acquired,id,Number(identity.created_at))
          else if (claim) {
            s.sessions = []
            s.codes = []
            for (const agent of s.agents) if (!agent.serviceAccountId) agent.revokedAt ??= Date.now()
            for (const approval of s.approvals) { approval.status='rejected'; approval.decidedAt=Date.now() }
            u.verified = true
            grantRole(u,env)
          }
          check(u.id===id && !s.disabled[id],'登录权限已变更',403)
          record(s,u.id,'auth.login')
        },{workspaces:[]})
      } catch (error) {
        if (error instanceof InviteDenied) issue = 'invitation_required'
        // D1 上只撤销本次新建、尚未开通且没有会话的身份。外键级联回收凭据。
        if (store.kind === 'd1' && error instanceof InviteDenied && provisional === id) {
          await access(store, async r => {
            const orphan = sql`id=${id} AND provisioned_at IS NULL AND NOT EXISTS
              (SELECT 1 FROM identity_sessions WHERE user_id=${id})`
            if ((await r.rows(sql`SELECT 1 FROM users WHERE ${orphan}`)).length)
              r.writes.push({query:sql`DELETE FROM users WHERE ${orphan}`,expected:1})
          },{global:true})
        }
        if (error instanceof HttpError) throw new APIError(error.status === 409 ? 'CONFLICT' : 'FORBIDDEN',{code:issue,message:error.message})
        throw error
      }
    },
  })
  return { auth, get issue() { return issue } }
}

function onlyCookies(response: Response) {
  const headers = new Headers()
  for (const value of response.headers.getSetCookie()) headers.append('set-cookie',value)
  return headers
}
function nativeRequest(env: Settings, req: Request, path: string, body?: unknown) {
  const origin = sandbox(env) ? new URL(req.url).origin : configuredOrigin(env)!
  const headers = new Headers(req.headers)
  headers.delete('content-length'); headers.delete('host')
  if (body) {headers.set('content-type','application/json');headers.set('origin',origin)}
  return new Request(new URL('/api/identity/'+path,origin), {method:body?'POST':'GET',headers, ...(body===undefined ? {} : {body:JSON.stringify(body)})})
}

function invalidOtp(code?: string) {
  return code === 'TOO_MANY_ATTEMPTS' ? new HttpError(401,'验证码尝试次数过多，请重新获取') : new HttpError(401,'验证码无效或已过期')
}

export async function sign(store: RelationalDb, env: Settings, req: Request, action: 'register'|'login'|'logout'|'one-tap'|'otp/send'|'otp/verify', input: Input) {
  if (action==='register' || action==='login') {
    check(typeof input.email==='string' && input.email.length<=254,'邮箱格式不正确')
    await throttle(store,'email:'+action+':'+input.email.toLowerCase().trim(),12,600000)
  }
  const emailOtp = action==='otp/send' || action==='otp/verify'
    ? await emailChallenge(store,env,req,emailOf(input.email),action==='otp/send',input.invite)
    : undefined
  const { auth: a } = await service(store,env,req,input,emailOtp)
  let native: Request
  if (emailOtp) {
    const {email,prepared,blocked} = emailOtp
    if (prepared) {
      const issued = await a.api.createVerificationOTP({body:{email,type:'sign-in'}})
      check(issued === prepared,'未能发送验证码，请稍后重试',503)
      return issuedLoginCode(env,prepared)
    }
    await throttle(store,'otp-verify:'+await otpLimitId(env,'email',email),5)
    const otp=input.otp ?? input.code
    check(typeof otp==='string' && /^\d{6}$/.test(otp),'验证码无效或已过期',401)
    if (blocked) {
      // 只校验、不消耗正确的验证码。新账户收到成功的邮箱证明后，允许补填邀请码。
      const proof = await a.handler(nativeRequest(env,req,'email-otp/check-verification-otp',{email,otp,type:'sign-in'}))
      const result=await proof.json() as {code?:string}
      if (proof.ok || result.code==='USER_NOT_FOUND') throw blocked
      throw invalidOtp(result.code)
    }
    const name = input.name ? nameOf(input.name) : email.split('@')[0].slice(0,60)
    native = nativeRequest(env,req,'sign-in/email-otp',{email,otp,name})
  } else if (action==='logout') native=nativeRequest(env,req,'sign-out',{})
  else if (action==='one-tap') {
    check(enabledOneTap(env),'此登录方式未启用',404)
    await consumeChallenge(store,req,input.idToken)
    native=nativeRequest(env,req,'one-tap/callback',{idToken:input.idToken})
  } else native=nativeRequest(env,req,action==='register'?'sign-up/email':'sign-in/email',{
    email:String(input.email).trim().toLowerCase(),password:input.password,...(action==='register'&&{name:nameOf(input.name)})})
  const result=await a.handler(native)
  if(!result.ok) {
    const code = result.status===422 && action==='register' ? 409 : result.status
    // Never relay provider diagnostics, claims or submitted credentials.
    const failed=await result.json().catch(()=>({})) as {code?:string;message?:string}
    const safe=failed.message?.startsWith('邀请码') || failed.message==='需要当前有效的邀请码' ? failed.message : undefined
    if (emailOtp && safe) throw new InviteDenied(safe)
    if (emailOtp && (code === 400 || failed.code === 'TOO_MANY_ATTEMPTS')) throw invalidOtp(failed.code)
    throw new HttpError(code,safe || (code===401?'账号或密码错误':code===403?'未获准登录':action==='register'?'未能完成注册':'登录未完成'))
  }
  const headers = onlyCookies(result)
  if(action==='logout') return Response.json({ok:true},{headers})
  const raw=await result.json() as {user:{id:string}}
  const projection=await read(store,q=>q.users(sql`WHERE id=${raw.user.id}`,action==='register'),{workspaces:[]})
  const user=projection.users[0]
  check(user && !projection.disabled[user.id], '无法确认账户状态',403)
  const extra=action==='register'?await deliver(store,env,'verify',user,projection.passwords[user.id],requestLanguage(req)):{}
  clearInvite(req,headers); clearIntake(req,headers)
  return Response.json({ok:true,user,...extra},{headers})
}

export async function social(store:RelationalDb, env:Settings, req:Request, provider:'google'|'github', callback=false) {
  const attempt = await service(store,env,req)
  const a = attempt.auth
  if (callback) {
    const r=await a.handler(req)
    const h=onlyCookies(r)
    const location=r.headers.get('location')
    const base = sandbox(env)?new URL(req.url).origin:configuredOrigin(env)!
    const uri = location && URL.canParse(location, base) ? new URL(location, base) : undefined
    const local = uri?.origin === base ? uri : undefined
    const target = local && authReturn(local.pathname + local.search)
    const success = !!target && !local?.searchParams.has('error') &&
      h.getSetCookie().some(value => /better-auth\.session_token=[^;]/.test(value))
    const lang = cookieValue(req, 'tenon_oauth_lang') ?? 'en'
    const retry = authReturn(local?.searchParams.get('callbackUrl'))
    const external = appReturn(success ? target : retry, lang)
    const reason = attempt.issue ?? (new URL(req.url).searchParams.get('error') === 'access_denied' ? 'cancelled' : 'oauth')
    h.set('location', external ? external + (success ? '' : '?authError=' + reason) : success
      ? localized(target!, isChinese(local!.pathname))
      : loginFailure(lang === 'zh', retry, reason))
    h.set('cache-control', 'private, no-store')
    h.set('referrer-policy', 'no-referrer')
    h.append('set-cookie',cookie(req,'tenon_oauth_lang','',0))
    if (success || reason === 'invitation_required') clearInvite(req,h)
    if (success) clearIntake(req,h)
    return new Response(null,{status:302,headers:h})
  }
  const params = new URL(req.url).searchParams
  const lang = params.get('lang')
  const zh = lang === 'zh'
  const target = authReturn(params.get('callbackUrl'))
  const out = await a.handler(nativeRequest(env,req,'sign-in/social',{
    provider, callbackURL: localized(target ?? '/', zh), errorCallbackURL: loginFailure(zh, target), disableRedirect:true,
  }))
  check(out.ok,'此登录方式不可用',404)
  const payload=await out.json() as {url?:string}
  check(payload.url,'未能启动第三方登录',503)
  const h=onlyCookies(out);h.set('location',payload.url);h.append('set-cookie',cookie(req,'tenon_oauth_lang',zh?'zh':lang==='ja'?'ja':'en',600))
  return new Response(null,{status:302,headers:h})
}

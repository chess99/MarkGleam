import { authReturn, loginFailure } from '../../auth-return.ts'
import { localized, isChinese } from '../../locale.ts'
import { configuredOrigin } from '../../contracts/site-origin.ts'
import { requestLanguage } from '../request-locale.ts'
import { sql } from 'drizzle-orm'
import { APIError } from 'better-auth/api'
import { intake, clearIntake } from '../acquisition.ts'
import { access } from '../db/repo.ts'
import { read, write } from '../db/select.ts'
import { accountMail, sendMail } from '../account-mail.ts'
import { product } from '../../product.ts'
import { emailOf, grantRole, signup, deliver } from '../auth.ts'
import { check, cookie, cookieValue, nameOf, record, sandbox, secret, sha, throttle, type Input, type Settings } from '../model.ts'
import { HttpError, type RelationalDb } from '../storage.ts'
import { identityService } from './config.ts'
import { clearInvite, consumeChallenge, enabledOneTap, invitation, InviteDenied, requireInvite } from './control.ts'
import { sessionLookup } from './session.ts'

const services = new WeakMap<Request, ReturnType<typeof identityService>>()
const previews = new WeakMap<Request, string>()
const sandboxKeys = new WeakMap<object, Promise<string>>()

async function signingKey(store: RelationalDb, env: Settings, request: Request) {
  if (env.BETTER_AUTH_SECRET) { check(env.BETTER_AUTH_SECRET.length >= 32, '身份服务密钥配置不完整', 503); return env.BETTER_AUTH_SECRET }
  check(sandbox(env) && store.mode === 'sandbox' && ['127.0.0.1','localhost','[::1]'].includes(new URL(request.url).hostname), '请配置身份服务密钥', 503)
  const k = 'identity:sandbox-key'
  if (!sandboxKeys.has(store)) {
    const result = access(store, async r => {
      const [row] = await r.rows(sql`SELECT value_json FROM app_config WHERE key=${k}`)
      if (row) return String(JSON.parse(String(row.value_json)))
      await r.window?.global()
      const value = secret()
      r.writes.push({ query:sql`INSERT INTO app_config(key,value_json,updated_at) VALUES(${k},${JSON.stringify(value)},${Date.now()}) ON CONFLICT(key) DO NOTHING`,expected:1 })
      return value
    }, { workspaces: [], queueKey:k }).catch(error => { sandboxKeys.delete(store); throw error })
    sandboxKeys.set(store,result)
  }
  return (await sandboxKeys.get(store))!
}

export function installLookup(store: RelationalDb, env: Settings, request: Request) {
  sessionLookup(request, async () => {
    if (!request.headers.get('cookie')?.includes('better-auth.session_token')) return ''
    const auth = await service(store,env,request)
    const state = await auth.api.getSession({headers:request.headers,query:{ disableCookieCache:true, disableRefresh:true }})
    return state?.session.id || ''
  })
}

async function service(store: RelationalDb, env: Settings, req: Request, input: Input = {}) {
  const prev = services.get(req)
  if (prev) return prev
  const origin = (sandbox(env) ? new URL(req.url).origin : configuredOrigin(env))
  check(origin, '请配置身份服务站点地址', 503)
  const key = await signingKey(store,env,req)
  const orm = (store as RelationalDb & {orm?: Parameters<typeof identityService>[0]['database']}).orm
  check(orm, '未挂接认证数据库', 503)
  const token = invitation(req,input.invite)
  let provisional:string | undefined
  const auth = identityService({ database:orm, dialect:store.kind === 'postgres' ? 'pg':'sqlite', origin, secret:key,
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? {clientId:env.GOOGLE_CLIENT_ID,clientSecret:env.GOOGLE_CLIENT_SECRET,oneTap:!!enabledOneTap(env)} : undefined,
    github: env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? {clientId:env.GITHUB_CLIENT_ID,clientSecret:env.GITHUB_CLIENT_SECRET} : undefined,
    sendLoginCode: product.emailOtp ? async (email, otp) => {
      const mail = accountMail(env)
      if (mail.mode === 'sandbox') {
        previews.set(req, otp)
        return
      }
      check(mail.mode === 'configured', '账户邮件不可用', 503)
      const subject = product.brand + ' · Sign-in code / 登录验证码 / ログインコード'
      const text = product.brand + ' · ' + otp + '\n\nValid for 5 minutes. Do not share this code.\n验证码 5 分钟内有效，请勿转发。\n有効期限は5分です。コードを他人に教えないでください。'
      const sent = await sendMail(mail, email, { subject, text, html:'<p><strong>'+otp+'</strong></p><p>'+text.slice(text.indexOf('\n')).trim().replaceAll('\n','<br>')+'</p>' }).catch(() => false)
      if (!sent) console.error(JSON.stringify({event:'otp_mail_failed', provider:mail.provider}))
      check(sent, '未能发送验证码', 503)
    } : undefined,
    beforeUser: async (email,verified) => {
      const path = new URL(req.url).pathname
      if ((path === '/api/auth/one-tap' || path.startsWith('/api/identity/callback/')) && !verified)
        throw new APIError('FORBIDDEN',{message:'身份提供方未验证此邮箱'})
      try { await access(store, async repo => {
        const existing = await repo.rows(sql`SELECT 1 FROM users WHERE email=${email}`)
        check(!existing.length,'账户已存在，请使用现有登录方式',409)
        await requireInvite(repo,env,token,email)
      }, {workspaces:[]}) } catch (error) {
        if (error instanceof HttpError) throw new APIError(error.status===409?'CONFLICT':'FORBIDDEN',{message:error.message})
        throw error
      }
    },
    userIdGenerated: id => { provisional = id },
    afterSession: async (userId, sessionId) => {
      await access(store, async r=>{
        const [w]=await r.rows(sql`SELECT id,version FROM workspaces WHERE owner_user_id=${userId} AND kind='personal'`)
        check(w,'账户工作区不可用',409)
        r.window?.observe(String(w.id),Number(w.version))
        const surplus = await r.rows(sql`SELECT id FROM identity_sessions WHERE user_id=${userId}
          ORDER BY CASE WHEN id=${sessionId} THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 100 OFFSET 10`)
        if (surplus.length) r.writes.push({query:sql`DELETE FROM identity_sessions WHERE user_id=${userId} AND id IN (${sql.join(surplus.map(s=>sql`${s.id}`),sql`, `)})`,expected:surplus.length})
      },{workspaces:[],queueKey:'identity:'+userId})
    },
    beforeSession: async id => {
      try {
        const [identity] = await access(store,r=>r.rows(sql`SELECT id,email,name,email_verified FROM identity_users WHERE id=${id}`),{workspaces:[]})
        check(identity,'认证账户不存在',401)
        const acquired = await intake(store,req,input.ref)
        const email = String(identity.email), verified = !!identity.email_verified
        await write(store,async q=>{
          await q.account(email,true,true,acquired.ref)
          if (!q.s.users.length) await requireInvite(q.repo,env,token,email,true)
        }, s=>{
          let u = s.users[0]
          if (!u) u = signup(s,env,email,nameOf(identity.name),verified,acquired,id)
          check(u.id===id && !s.disabled[id],'登录权限已变更',403)
          if (verified && !u.verified && new URL(req.url).pathname === '/api/auth/otp/verify') {
            u.verified = true
            grantRole(u,env)
          }
          record(s,u.id,'auth.login')
        },{workspaces:[]})
      } catch (error) {
        // Better Auth on D1 writes identity/account before it asks for a session. When
        // the last invite slot was lost, let that email retry with another code. Only
        // clean up this request's new, unprovisioned identity on proof of invite rejection.
        if (error instanceof InviteDenied && provisional === id) {
          const orphan = sql`id=${id} AND NOT EXISTS(SELECT 1 FROM users WHERE id=${id})
            AND NOT EXISTS(SELECT 1 FROM identity_sessions WHERE user_id=${id})`
          await access(store, async r => {
            await r.window?.global()
            const [row]=await r.rows(sql`SELECT id,(SELECT COUNT(*) FROM identity_accounts WHERE user_id=${id}) AS accounts
              FROM identity_users WHERE ${orphan} ${r.pg ? sql`FOR UPDATE` : sql``}`)
            if(!row) return
            const expected=Number(row.accounts)
            if(expected) r.writes.push({query:sql`DELETE FROM identity_accounts WHERE user_id=${id}
              AND EXISTS(SELECT 1 FROM identity_users WHERE ${orphan})`,expected})
            r.writes.push({query:sql`DELETE FROM identity_users WHERE ${orphan}`,expected:1})
          },{workspaces:[]})
        }
        if (error instanceof HttpError) throw new APIError('FORBIDDEN',{message:error.message})
        throw error
      }
    },
  })
  services.set(req,auth)
  return auth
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

export async function sign(store: RelationalDb, env: Settings, req: Request, action: 'register'|'login'|'logout'|'one-tap'|'otp/send'|'otp/verify', input: Input) {
  if (action==='register' || action==='login') {
    check(typeof input.email==='string' && input.email.length<=254,'邮箱格式不正确')
    await throttle(store,'email:'+action+':'+input.email.toLowerCase().trim(),12,600000)
  }
  const a = await service(store,env,req,input)
  let native: Request
  if (action==='otp/send' || action==='otp/verify') {
    check(product.emailOtp && accountMail(env).mode !== 'unavailable','账户邮件不可用',503)
    const email = emailOf(input.email)
    if (action==='otp/send') {
      const key = await sha('otp-send:'+email)
      const now = Date.now()
      try {
        await store.atomic([{query:sql`INSERT INTO tenon_limits(id,hits,until_ms) VALUES(${key},1,${now+55000})
          ON CONFLICT(id) DO UPDATE SET until_ms=excluded.until_ms WHERE tenon_limits.until_ms<=${now}`,expected:1}])
      } catch (error) {
        if (error instanceof HttpError && error.status===409) throw new HttpError(429,'请求过于频繁，请稍后再试')
        throw error
      }
      native = nativeRequest(env,req,'email-otp/send-verification-otp',{email,type:'sign-in'})
    } else {
      await throttle(store,'otp-verify:'+email,5)
      check(typeof input.otp==='string' && /^\d{6}$/.test(input.otp), '验证码无效或已过期', 400)
      native = nativeRequest(env,req,'sign-in/email-otp',{email,otp:input.otp,name:email.split('@')[0].slice(0,60)})
    }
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
    throw new HttpError(code,safe || (code===401?'账号或密码错误':code===403?'未获准登录':action==='register'?'未能完成注册':'登录未完成'))
  }
  const headers = onlyCookies(result)
  if (action==='otp/send') return Response.json({ok:true,...(sandbox(env) && {previewCode:previews.get(req)})},{headers})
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
  const a=await service(store,env,req)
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
    const zh = cookieValue(req, 'tenon_oauth_lang') === 'zh'
    h.set('location', success ? localized(target!, isChinese(local!.pathname)) :
      loginFailure(zh, authReturn(local?.searchParams.get('callbackUrl'))))
    h.append('set-cookie',cookie(req,'tenon_oauth_lang','',0))
    if(success) { clearInvite(req,h);clearIntake(req,h) }
    return new Response(null,{status:302,headers:h})
  }
  const params = new URL(req.url).searchParams
  const zh = params.get('lang') === 'zh'
  const target = authReturn(params.get('callbackUrl'))
  const out = await a.handler(nativeRequest(env,req,'sign-in/social',{
    provider, callbackURL: localized(target ?? '/', zh), errorCallbackURL: loginFailure(zh, target), disableRedirect:true,
  }))
  check(out.ok,'此登录方式不可用',404)
  const payload=await out.json() as {url?:string}
  check(payload.url,'未能启动第三方登录',503)
  const h=onlyCookies(out);h.set('location',payload.url);h.append('set-cookie',cookie(req,'tenon_oauth_lang',zh?'zh':'en',600))
  return new Response(null,{status:302,headers:h})
}

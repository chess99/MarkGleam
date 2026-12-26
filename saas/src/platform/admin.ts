import { message } from '../contracts/messages.ts'
import { configuredOrigin } from '../contracts/site-origin.ts'
import { botEndpoint, secureURL } from './service-probes.ts'
import { moduleStores } from './modules.ts'
import { enabled } from '../product.ts'
import { accountMail } from './account-mail.ts'
import { revokeMemberships } from './roles.ts'
import type { User } from '../domain/index.ts'
import { providers } from '../providers/index.ts'
import { check, oauthNames, sandbox, type Input, type Settings, type SelectedRecords } from './model.ts'

export function updateUser(s: SelectedRecords, env: Settings, actor: User, input: Input) {
  check(actor.role === 'admin', '需要管理员权限', 403)
  const user = s.users.find(v => v.id === input.id)
  check(user, '未找到用户', 404)
  check(user.id !== actor.id && user.email !== env.ADMIN_EMAIL?.toLowerCase().trim() &&
    !(sandbox(env) && user.id === s.ownerId), '不能修改自己或站点所有者', 403)
  check(input.disabled !== undefined || input.role !== undefined, '请选择修改内容')
  if (input.role !== undefined) {
    check(input.role === 'admin' || input.role === 'user', '角色无效')
    check(sandbox(env) || input.role !== 'admin' || user.verified, '请先验证用户邮箱')
    user.role = input.role
  }
  if (input.disabled !== undefined) {
    check(typeof input.disabled === 'boolean', '停用状态无效')
    if (input.disabled) s.disabled[user.id] = Date.now()
    else delete s.disabled[user.id]
  }
  if (input.disabled === true || input.role !== undefined) revokeMemberships(s, user.id)
  // 权限边界变化时统一撤销会话、授权和未消费链接。
  s.sessions = s.sessions.filter(v => v.userId !== user.id)
  s.codes = s.codes.filter(v => v.userId !== user.id)
  for (const agent of s.agents) if (agent.userId === user.id) agent.revokedAt ??= Date.now()
  const body = message(input.disabled === true ? 'account.disabled' : input.disabled === false ? 'account.enabled' : 'account.roleChanged', { admin:user.role==='admin' })
  s.domain.timeline.unshift({ id: crypto.randomUUID(), userId: user.id, body, context: { kind: input.disabled === true ? 'account.disabled' : input.disabled === false ? 'account.enabled' : 'account.roleChanged' }, createdAt: Date.now() })
}
export function services(env: Settings) {
  const { payments, models } = providers(env)
  function status(id: string, name: string, configured: unknown, testable=true) {
    return { id, name, configured: !!configured, testable: !!configured && testable && !sandbox(env) }
  }
  return [
    status('webhook', 'Webhook', env.NOTIFY_WEBHOOK_URL && env.NOTIFY_SECRET),
    status('wecom', 'WeCom', env.WECOM_WEBHOOK_URL),
    status('feishu', 'Feishu', env.FEISHU_WEBHOOK_URL),
    status('lark', 'Lark', env.LARK_WEBHOOK_URL),
    status('telegram', 'Telegram', env.TELEGRAM_CHAT_ID && env.TELEGRAM_BOT_TOKEN),
    status('email', accountMail(env).provider === 'cloudflare' ? 'Cloudflare Email' : 'Resend', accountMail(env).mode === 'configured'),
    status('google', 'Google OAuth', oauthNames(env).includes('google')),
    status('github', 'GitHub OAuth', oauthNames(env).includes('github')),
    ...(enabled('billing') ? [status('stripe', 'Stripe', payments.includes('stripe'))] : []),
    ...(enabled('billing') ? [status('paypal', 'PayPal', payments.includes('paypal'))] : []),
    ...(enabled('billing') ? [status('creem', 'Creem', payments.includes('creem'))] : []),
    ...(enabled('billing') ? [status('alipay', 'Alipay', payments.includes('alipay'))] : []),
    ...(enabled('billing') ? [status('wechat', 'WeChat Pay', payments.includes('wechat'))] : []),
    ...(enabled('ai') ? [status('openai', 'OpenAI', models.includes('openai'), !env.OPENAI_BASE_URL)] : []),
    ...(enabled('ai') ? [status('gemini', 'Gemini', models.includes('gemini'))] : []),
    ...(enabled('ai') ? [status('replicate','Replicate',env.REPLICATE_API_TOKEN)] : []),
    ...(enabled('ai') ? [status('fal','fal',env.FAL_KEY)] : []),
    ...(enabled('ai') ? [status('kie','Kie',env.KIE_API_KEY)] : []),
    ...(enabled('ai') ? [status('images','AI result storage',moduleStores.some(m => m.hasStorage?.(env)))] : []),
    ...(enabled('content') ? [status('files.blog','Public content storage',env.fileReadChecks?.blog)] : []),
    ...(enabled('support') ? [status('files.tickets','Private support storage',env.fileReadChecks?.tickets)] : []),
    status('files.avatars','Avatar storage',env.fileReadChecks?.avatars),
  ]
}

export async function testService(env: Settings, id: unknown, singleDraft=false) {
  check(!sandbox(env) && (singleDraft || services(env).some(v => v.id===id && v.testable)), '此服务暂不可测试')
  if(id==='files.blog'||id==='files.tickets'||id==='files.avatars'){
    const read=env.fileReadChecks?.[id.slice(6) as 'blog'|'tickets'|'avatars']
    check(read,'配置不完整')
    const ok=await read().then(()=>true,()=>false)
    check(ok,'连接失败，请检查网络、密钥和只读权限',502)
    return {ok:true}
  }
  if(id==='telegram'){
    check(/^\d+:[A-Za-z0-9_-]+$/.test(env.TELEGRAM_BOT_TOKEN!) && /^(-?\d+|@[a-zA-Z0-9_]+)$/.test(env.TELEGRAM_CHAT_ID!),'配置格式无效')
    const resp=await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/getMe',{
      method:'GET',redirect:'error',signal:AbortSignal.timeout(8000)}).catch(()=>null)
    const accepted=resp?.ok && (await resp.json().catch(()=>null))?.ok===true
    if(!resp?.bodyUsed) await resp?.body?.cancel()
    check(accepted,'连接失败，请检查网络、密钥和只读权限',502)
    return {ok:true}
  }
  const endpoints = [
    ['email','https://api.resend.com/domains',(singleDraft || accountMail(env).provider==='resend')?env.RESEND_API_KEY?.trim():undefined],
    ['stripe','https://api.stripe.com/v1/balance',env.STRIPE_SECRET_KEY],
    ['creem',(env.PAYMENT_TEST_MODE==='true'?'https://test-api.creem.io':'https://api.creem.io')+'/v1/products/search?page_number=1&page_size=1',env.CREEM_API_KEY],
    ['openai','https://api.openai.com/v1/models',env.OPENAI_API_KEY],
    ['gemini','https://generativelanguage.googleapis.com/v1beta/models',env.GEMINI_API_KEY],
    ['replicate','https://api.replicate.com/v1/account',env.REPLICATE_API_TOKEN],
    ['kie','https://api.kie.ai/api/v1/chat/credit',env.KIE_API_KEY],
  ]
  const remote=endpoints.find(([name,,key])=>name===id && key)
  if(remote) {
    const [,url,key]=remote
    const headers:Record<string,string>=id==='gemini'?{'x-goog-api-key':key!}:id==='creem'?{'x-api-key':key!}:{authorization:'Bearer '+key}
    const result=await fetch(url!,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(8000)}).catch(()=>null)
    const accepted=result?.ok && (id!=='kie' || (await result.json().catch(()=>null))?.code===200)
    if(!result?.bodyUsed) await result?.body?.cancel()
    check(accepted,'连接失败，请检查网络、密钥和只读权限',502)
    return {ok:true}
  }
  // These adapters cannot be tested end-to-end without writing an object, charging,
  // initiating login, or delivering a message. Never present configuration as a receipt.
  let valid=true
  if(id==='feishu'||id==='lark') valid=botEndpoint(id,id==='feishu'?env.FEISHU_WEBHOOK_URL:env.LARK_WEBHOOK_URL)
  if(id==='wecom') valid=!!env.WECOM_WEBHOOK_URL?.match(/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[a-zA-Z0-9_-]+$/)
  if(id==='webhook') valid=secureURL(env.NOTIFY_WEBHOOK_URL) && (env.NOTIFY_SECRET?.length??0)>=8
  if(id==='google'||id==='github') valid=!!configuredOrigin(env)
  if(id==='images' && env.testR2) return {ok:true,evidence:'configuration' as const}
  if(id==='images') valid=moduleStores.some(m => m.hasBucket?.(env)) ? secureURL(env.S3_ENDPOINT,true) && secureURL(env.S3_PUBLIC_URL) &&
    /^[a-z0-9][a-z0-9.-]+$/.test(env.S3_BUCKET!) && /^[a-z0-9-]+$/.test(env.S3_REGION!)
    : secureURL(env.IMAGE_PUT_URL) && secureURL(env.IMAGE_PUBLIC_URL)
  check(valid,'配置格式无效')
  return {ok:true,evidence:'configuration' as const}
}

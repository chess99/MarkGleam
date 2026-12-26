import { configuredOrigin } from '../contracts/site-origin.ts'
import { product } from '../product.ts'
import { sendCloudflareEmail, validCloudflareId, validCloudflareToken } from '../integrations/cloudflare/server/client.ts'
import { sandbox, type Settings } from './model.ts'

const controls = /[\u0000-\u001f\u007f]/
const addressPattern = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/

// This is a local configuration check, never a provider or delivery check.
export function accountMail(env: Settings) {
  if (sandbox(env)) return { mode: 'sandbox', provider: undefined } as const
  const unavailable = { mode: 'unavailable', provider: undefined } as const
  const from = env.EMAIL_FROM?.trim(), key = env.RESEND_API_KEY?.trim()
  const rawReplyTo = env.EMAIL_REPLY_TO ?? product.supportEmail
  const replyTo = rawReplyTo?.trim()
  const accountId = env.CLOUDFLARE_EMAIL_ACCOUNT_ID, token = env.CLOUDFLARE_EMAIL_API_TOKEN
  const rest = !!(accountId || token)
  const provider = env.EMAIL_PROVIDER || (rest || env.EMAIL ? 'cloudflare' : 'resend')
  const app = configuredOrigin(env)
  if (!app?.startsWith('https://') || !from || controls.test(env.EMAIL_FROM!) ||
    controls.test(rawReplyTo ?? '') || (replyTo && (replyTo.length > 254 || !addressPattern.test(replyTo)))) return unavailable
  const mailbox = from.match(/^([^<>]+?)\s*<\s*([^<>\s]+)\s*>$/)
  const address = mailbox?.[2] ?? from
  if (address.length > 254 || !addressPattern.test(address)) return unavailable
  const base = { mode:'configured', origin:app, replyTo } as const
  if (provider === 'resend' && key && /^[!-~]{8,2048}$/.test(key))
    return { ...base, from, provider, key } as const
  if (provider !== 'cloudflare') return unavailable
  const displayName = mailbox?.[1].trim().replace(/^"(.*)"$/, '$1').replace(/\\(["\\])/g, '$1').trim()
  const cloudflare = { ...base, from:address, provider, displayName } as const
  // 显式提供 REST 配置时不回退到其他账户的 Worker 绑定。
  if (rest) {
    if (!validCloudflareId(accountId) || !validCloudflareToken(token)) return unavailable
    return { ...cloudflare, accountId, key:token, access:env.cloudflareAccess } as const
  }
  if (typeof env.EMAIL?.send !== 'function') return unavailable
  return { ...cloudflare, binding:env.EMAIL } as const
}

export type MailKind = 'reset'|'verify'|'ticket'
type Config = Extract<ReturnType<typeof accountMail>, {mode:'configured'}>
type Brand = {brand:string;brandZh:string}
type Language = import('./request-locale.ts').Language
const escape = (s:string) => s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))

export function mailTemplate(site:Brand,lang:Language,kind:MailKind,url:URL) {
  const zh=lang==='zh', brand=zh ? site.brandZh || site.brand : site.brand
  const [action,intro] = (zh ? {
    reset:['重置密码','请在 30 分钟内打开链接重置密码。'],
    verify:['验证邮箱','请在 30 分钟内打开链接确认你的邮箱。'],
    ticket:['查看客服回复','客服已回复你的工单。请登录后查看回复。'],
  } : {
    reset:['Reset your password','Use the link within 30 minutes to choose a new password.'],
    verify:['Verify your email','Use the link within 30 minutes to verify your email address.'],
    ticket:['View support reply','Support replied to your ticket. Sign in to read the reply.'],
  })[kind]
  const footer=kind==='ticket' ? (zh?'为保护隐私，邮件不含工单正文或附件。':'For your privacy, ticket text and attachments are not included.')
    : (zh?'若非本人操作，请忽略此邮件。':'If you did not request this, you can ignore this email.')
  const subject=brand+' · '+action
  return {subject, text:subject+' — '+intro+'\n'+url.href+'\n\n'+footer,
    html:'<!doctype html><html lang="'+(zh?'zh-CN':'en')+'"><body style="background:#faf8f3;color:#231f1b;font:16px/1.6 system-ui,sans-serif"><main style="max-width:520px;margin:32px auto;padding:24px;background:white;border-top:4px solid #b43722"><p>'+escape(brand)+'</p><h1>'+escape(action)+'</h1><p>'+escape(intro)+'</p><p><a style="color:#a32e1b" href="'+escape(url.href)+'">'+escape(action)+'</a></p><small>'+escape(footer)+'</small></main></body></html>'}
}
export async function sendMail(config:Config,to:string,content:ReturnType<typeof mailTemplate>,key?:string,onResponse?:(status:number)=>void) {
  if (to.length > 254 || controls.test(to) || !addressPattern.test(to) || controls.test(content.subject)) return false
  if(config.provider==='cloudflare') {
    const { displayName:name, from, replyTo } = config
    if ('accountId' in config) {
      const token = config.access ? await config.access('email') : config.key
      return sendCloudflareEmail(token, config.accountId, {
        from:name ? {name,address:from} : from, to, ...(replyTo && {reply_to:replyTo}), ...content,
      })
    }
    const result=await config.binding.send({from:name ? {name,email:from} : from,to,...(replyTo&&{replyTo}),...content})
    return !!result?.messageId
  }
  const res=await fetch('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{'content-type':'application/json',authorization:'Bearer '+config.key,...(key&&{'Idempotency-Key':key})},
    body:JSON.stringify({from:config.from,to:[to],...(config.replyTo&&{reply_to:config.replyTo}),...content})})
  onResponse?.(res.status)
  await res.body?.cancel()
  return res.ok
}

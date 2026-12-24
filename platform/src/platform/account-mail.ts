import { configuredOrigin } from '../contracts/site-origin.ts'
import { product } from '../product.ts'
import { sandbox, type Settings } from './model.ts'

// This is a local configuration check, never a provider or delivery check.
export function accountMail(env: Settings) {
  if (sandbox(env)) return { mode: 'sandbox' } as const
  const from = env.EMAIL_FROM?.trim(), key = env.RESEND_API_KEY?.trim()
  const rawReplyTo = env.EMAIL_REPLY_TO ?? product.supportEmail
  const replyTo = rawReplyTo?.trim()
  const provider = env.EMAIL_PROVIDER || (env.EMAIL ? 'cloudflare' : 'resend')
  const binding = env.EMAIL
  const app = configuredOrigin(env)
  const mailbox = from?.match(/^(?:[^<>\u0000-\u001f\u007f]+ <([^<>]+)>|([^<>]+))$/)
  const address = mailbox?.[1] ?? mailbox?.[2]
  if (rawReplyTo && /[\u0000-\u001f\u007f<>]/.test(rawReplyTo)) return { mode: 'unavailable' } as const
  if (replyTo && (replyTo.length > 254 ||
      !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(replyTo))) return { mode: 'unavailable' } as const
  if (!app || !from || !address || address.length > 254 ||
      !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address) ||
      !['resend','cloudflare'].includes(provider) ||
      (provider === 'cloudflare' ? typeof binding?.send !== 'function' : (!key || !/^[!-~]{8,2048}$/.test(key)))) return { mode: 'unavailable' } as const
  try {
    const url = new URL(app)
    if (!/^https:\/\/[^/?#\\\s]+\/?$/i.test(app) || url.protocol !== 'https:' ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
        app.includes('@')) return { mode: 'unavailable' } as const
    return provider === 'cloudflare' ? { mode:'configured',origin:url.origin,from:address,provider:'cloudflare',binding:binding!,replyTo } as const
      : { mode:'configured',origin:url.origin,from,provider:'resend',key:key!,replyTo } as const
  } catch {
    return { mode: 'unavailable' } as const
  }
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
export async function sendMail(config:Config,to:string,content:ReturnType<typeof mailTemplate>,key?:string) {
  if(config.provider==='cloudflare') {
    const result=await config.binding.send({from:config.from,to,...(config.replyTo&&{replyTo:config.replyTo}),...content})
    return !!result?.messageId
  }
  const res=await fetch('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{'content-type':'application/json',authorization:'Bearer '+config.key,...(key&&{'Idempotency-Key':key})},
    body:JSON.stringify({from:config.from,to:[to],...(config.replyTo&&{reply_to:config.replyTo}),...content})})
  await res.body?.cancel()
  return res.ok
}

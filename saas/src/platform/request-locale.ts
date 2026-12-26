import { renderMessage } from '../contracts/messages.ts'
import { chinese, english } from './server-messages.ts'
import { isChinese } from '../locale.ts'

export type Language = 'en' | 'zh'
// Navigation wins over a browser's preferred language; a Chinese speaker may deliberately visit /.
export function requestLanguage(req: Request): Language {
  const selected = req.headers.get('x-tenon-language')
  if (selected === 'zh' || selected === 'en') return selected
  const ref = req.headers.get('referer')
  if (ref && URL.canParse(ref)) {
    const u = new URL(ref)
    if (u.origin === new URL(req.url).origin && !u.pathname.startsWith('/api/')) return isChinese(u.pathname) ? 'zh' : 'en'
  }
  for (const {name,q} of (req.headers.get('accept-language') ?? '').split(',').map(s => {
    const [name,weight] = s.trim().toLowerCase().split(';')
    return {name:name.split('-')[0],q:weight ? Number(weight.trim().replace(/^q=/,'')):1}
  }).filter(x=>x.q>0 && x.q<=1).sort((a,b)=>b.q-a.q)) {
    if (q && (name==='zh' || name==='en')) return name
  }
  return 'zh'
}

export function systemText(value: string, lang: Language, fallback: string) {
  const rendered = renderMessage(value, lang)
  if (rendered !== undefined) return rendered
  if (lang === 'zh') return Object.hasOwn(chinese, value) ? chinese[value] : value
  if (Object.hasOwn(chinese, value)) return value
  if (Object.hasOwn(english, value)) return english[value]
  return fallback
}

export function errorText(message:string,lang:Language,status=400) {
  return systemText(message,lang, ({401:'Sign in to continue.',403:'Permission denied.',404:'Not found.',409:'The record has changed. Refresh before trying again.',429:'Too many requests. Try again later.'} as Record<number,string>)[status] ?? (status>=500?'Service temporarily unavailable.':'The request could not be completed. Check the supplied details.'))
}
type CopyRow = {body?:string; title?:string; error?:string}
export function localizedRows(rows: unknown, type:'timeline'|'notifications'|'tasks',lang:Language) {
  if (!Array.isArray(rows)) return
  for(const row of rows as CopyRow[]) {
    if (type==='tasks') { if (row.error) row.error=errorText(row.error,lang); continue }
    if (row.body) row.body=renderMessage(row.body,lang) ?? row.body
    if (row.title) row.title=renderMessage(row.title,lang) ?? row.title
  }
}
// Operates only on server-authored presentation fields; posts, ticket messages, prompts, and names are untouched.
export function localizedResults(name:string,result:unknown,lang:Language) {
  if (!result || typeof result!=='object') return
  const r=result as Record<string,unknown>
  if (name === 'ai.finish' && typeof r.error === 'string') r.error = errorText(r.error,lang)
  const ledger = name==='my.ledger' || name==='billing.creditLedger' ? r.items : (name==='state' || name==='workspace.read') ? r.ledger : null
  if (Array.isArray(ledger)) for (const item of ledger)
    if (typeof item.reason === 'string') item.reason = renderMessage(item.reason, lang) ?? item.reason
  if ((name === 'my.rights' || name === 'billing.rights') && Array.isArray(r.items))
    for (const item of r.items) {
      // 会员名称和试用名称来自运营者，不能将其解释成消息。
      if (['grant','expire','refund','revoke'].includes(item.kind) && typeof item.label === 'string')
        item.label = renderMessage(item.label, lang) ?? item.label
    }
  if(name==='delivery.list' && Array.isArray(r.items)) for(const item of r.items) if(typeof item.lastError==='string') item.lastError=systemText(item.lastError,lang,item.lastError)
  if (name === 'my.conversation') localizedRows(r.turns, 'tasks', lang)
  for (const k of ['timeline','notifications','tasks'] as const) {
    if(name==='workspace.read' || name==='state') localizedRows(r[k],k,lang)
    if(name==='my.'+k || (k==='timeline' && ['admin.timeline','admin.activity'].includes(name))) localizedRows(r.items,k,lang)
  }
}

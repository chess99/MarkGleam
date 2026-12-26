import { enabled } from '../product.ts'
import { botEndpoint } from './service-probes.ts'
import { accountMail, sendMail, mailTemplate } from './account-mail.ts'
import { readPresentation } from './site-presentation.ts'
import { requestSettings, settingsEnabled } from './settings.ts'
import { notificationPayload, validEvent } from './notification-text.ts'
import { decode, readOnly } from './db/repo.ts'
import { sql, type SQL } from 'drizzle-orm'
import { hex, object, sandbox, type Delivery, type Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'

export function channels(env: Settings) {
  const active: string[] = []
  if (sandbox(env)) return active
  if (env.NOTIFY_WEBHOOK_URL && env.NOTIFY_SECRET) active.push('webhook')
  if (env.LARK_WEBHOOK_URL) active.push('lark')
  if (env.FEISHU_WEBHOOK_URL) active.push('feishu')
  if (env.WECOM_WEBHOOK_URL) active.push('wecom')
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) active.push('telegram')
  if (enabled('support') && (accountMail(env).mode==='configured' || (env.TENON_SETTINGS_ENABLED==='true' && env.EMAIL_FROM))) active.push('ticket-email')
  return active
}

// Lark/Feishu custom bot protocol: HMAC-SHA256 of the empty message;
// the UTF-8 key is the current Unix second, a newline, and the signing secret.
export async function botAuth(secret:string | undefined,now=Date.now()) {
  if(!secret) return {}
  const timestamp=String(Math.floor(now/1000))
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(timestamp+'\n'+secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  const bytes=new Uint8Array(await crypto.subtle.sign('HMAC',key,new Uint8Array(0)))
  return {timestamp,sign:btoa(String.fromCharCode(...bytes))}
}
export function canFlush(env:Settings) {return channels(env).length>0 || settingsEnabled(env)}
async function send(store:RelationalDb, job: Delivery, env: Settings) {
  if(job.channel==='ticket-email') {
    // Only committed operator replies; recheck the ticket, workspace and verified owner at delivery.
    const event=job.payload
    if(event.eventType!=='ticket.reply' || event.facts?.actorRole!=='support')
      return 'Invalid ticket notification'
    const [user]=await readOnly(store,repo=>repo.rows(sql`SELECT u.email, c.value_json FROM users u JOIN tickets t ON t.user_id=u.id
      LEFT JOIN app_config c ON c.key=('contact-locale:' || u.id)
      WHERE t.id=${event.aggregateId} AND t.workspace_id=${event.workspaceId}
        AND u.id<>${event.facts?.actorId ?? ''} AND u.verified=${true} AND u.disabled_at IS NULL`),{workspaces:[]})
    if(!user) return 'Ticket recipient is unavailable'
    const mail=accountMail(env)
    if(mail.mode!=='configured') return 'Email transport is not configured'
    const lang=user.value_json==='"zh"'?'zh':'en'
    const content=mailTemplate(await readPresentation(store),lang,'ticket',new URL(lang==='zh'?'/zh/settings/tickets':'/settings/tickets',mail.origin))
    return await sendMail(mail,String(user.email),content,job.id) ? undefined : 'Email was not accepted'
  }
  const { channel } = job
  const headers = new Headers({ 'content-type': 'application/json' })
  let endpoint = ''
  let body = ''
  if (channel === 'webhook') {
    endpoint = env.NOTIFY_WEBHOOK_URL!
    const event = job.payload
    body = JSON.stringify({
      eventId: event.eventId, eventType: event.eventType, workspaceId: event.workspaceId,
      aggregateId: event.aggregateId, occurredAt: event.occurredAt, version: 1,
    })
    const encode = new TextEncoder()
    const key = await crypto.subtle.importKey('raw', encode.encode(env.NOTIFY_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const timestamp = String(Math.floor(Date.now() / 1000))
    const mac = await crypto.subtle.sign('HMAC', key, encode.encode(timestamp + '.' + body))
    headers.set('X-Tenon-Timestamp', timestamp)
    headers.set('X-Tenon-Signature', 'sha256=' + hex(mac))
  } else if (channel === 'feishu' || channel==='lark') {
    endpoint = (channel==='lark' ? env.LARK_WEBHOOK_URL : env.FEISHU_WEBHOOK_URL)!
    if(!botEndpoint(channel,endpoint)) return 'Invalid bot endpoint'
    const auth=await botAuth(channel==='lark'?env.LARK_SIGNING_SECRET:env.FEISHU_SIGNING_SECRET)
    body = JSON.stringify({...notificationPayload(job,env),...auth})
  } else if (channel === 'wecom') {
    endpoint = env.WECOM_WEBHOOK_URL!
    if (!endpoint.startsWith('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?')) return '企微地址无效'
    body = JSON.stringify(notificationPayload(job, env))
  } else if (channel === 'telegram') {
    endpoint = 'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage'
    body = JSON.stringify(notificationPayload(job, env))
  } else return '未知渠道'
  if (!endpoint.startsWith('https://')) return '请配置 HTTPS 地址'
  const result = await fetch(endpoint, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(8000) })
  if (!result.ok || channel === 'webhook') {
    await result.body?.cancel()
    return result.ok ? undefined : 'HTTP ' + result.status
  }
  const value: unknown = await result.json()
  if (object(value) && (channel === 'telegram' ? value.ok === true :
    (channel === 'feishu' || channel==='lark') ? value.code === 0 || value.StatusCode === 0 : value.errcode === 0)) return
  return '通知渠道拒绝请求'
}

// 领取与确认分别是一条条件写，网络请求期间不持有事务或工作区版本。
// D1 的 RETURNING 直接返回本次领取的记录，不需要再次扫描租约。
function returning(store: RelationalDb, query: SQL) {
  if (store.kind === 'd1') return store.rows(query)
  return store.unit(tx => tx.rows(query))
}

export async function flush(store: RelationalDb, env: Settings, committed?: string[]) {
  if (committed?.length === 0) return
  env = await requestSettings(store, env)
  const active = channels(env)
  if (!active.length) return
  const targeted = committed ? sql`AND id IN (${sql.join(committed.map(id => sql`${id}`), sql`, `)})` : sql``
  const lease = crypto.randomUUID(), now = Date.now()
  const lock = store.kind === 'postgres' ? sql`FOR UPDATE SKIP LOCKED` : sql``
  const claimed = await returning(store, sql`UPDATE outbox_deliveries SET lease=${lease}, next_at=${now + 60_000}
    WHERE status='pending' AND next_at<=${now} AND id IN (
      SELECT id FROM outbox_deliveries WHERE status='pending' AND next_at<=${now} ${targeted}
        AND channel IN (${sql.join(active.map(v => sql`${v}`), sql`, `)})
      ORDER BY next_at, created_at, id LIMIT 4 ${lock}
    ) RETURNING *`)
  // 单条损坏的数据不应占用整个批次的租约，也不能被当作另一种通知发送。
  const results = await Promise.all(claimed.map(async row => {
    const id = String(row.id), attempts = Number(row.attempts)
    let job: Delivery | undefined
    try { job = decode(row) as Delivery } catch { /* 损坏的 JSON 按无效事件处理 */ }
    if (!job || !validEvent(job.payload, job.operation))
      return { id, attempts, error: '通知事件格式或版本无效', invalid: true }
    const error = await send(store, job, env).catch(() => '网络异常或响应无效')
    return { id, attempts, error, invalid: false }
  }))
  for (const { id, attempts, error, invalid } of results) {
    const status = !error ? 'sent' : invalid || attempts + 1 >= 5 ? 'failed' : 'pending'
    const next = status === 'pending' ? Date.now() + 60_000 * 2 ** attempts : 0
    // 超时后若已被另一实例领取，过期投递的结果必须丢弃。
    await returning(store, sql`UPDATE outbox_deliveries SET lease=NULL, attempts=attempts+1, last_error=${error ?? null},
      status=${status}, next_at=${next} WHERE id=${id} AND lease=${lease} RETURNING id`)
  }
}

import { product } from '../product.ts'
import type { DomainEvent, EventFacts } from '../domain/model.ts'
import type { Delivery, EventPayload, Settings } from './model.ts'

const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)
const providers: Record<string, string> = { stripe: 'Stripe', paypal: 'PayPal', creem: 'Creem', alipay: 'Alipay', wechat: 'WeChat Pay' }

// Allowlist at capture and again at render; never spread an order, ticket, user or approval.
export function safeFacts(input?: EventFacts): EventFacts {
  const facts: EventFacts = {}
  if (!input) return facts
  if (uuid(input.actorId)) facts.actorId = input.actorId
  if (uuid(input.orderId)) facts.orderId = input.orderId
  if (input.actorRole === 'agent' || input.actorRole === 'support' || input.actorRole === 'customer') facts.actorRole = input.actorRole
  if (input.provider && Object.hasOwn(providers, input.provider)) facts.provider = input.provider
  if (Number.isSafeInteger(input.amount) && input.amount! >= 0 && (input.currency === 'USD' || input.currency === 'CNY')) {
    facts.amount = input.amount
    facts.currency = input.currency
  }
  return facts
}

const templates = {
  'auth.register': ['Account registered', '新账户已注册', 'Account', '账户', 'users'],
  'order.paid': ['Payment received', '订单已收款', 'Order', '订单', 'orders'],
  'order.refunded': ['Full refund confirmed', '订单已确认全额退款', 'Order', '订单', 'refunds'],
  'affiliate.withdraw': ['Withdrawal awaiting review', '佣金提现待审核', 'Withdrawal', '提现申请', 'affiliate'],
  'submission.create': ['Showcase submission created', '展示申请已创建', 'Submission', '投稿', 'submissions'],
  'ticket.open': ['New support ticket', '收到新工单', 'Ticket', '工单', 'tickets'],
  'ticket.reply': ['New ticket reply', '工单有新回复', 'Ticket', '工单', 'tickets'],
  'approval.pending': ['Agent request awaiting approval', '代理请求待审批', 'Approval', '审批单', 'approvals'],
} as const satisfies Record<DomainEvent['eventType'], readonly [string, string, string, string, string]>

// 新事件类型须同时提供模板。无法识别的载荷只在本站标记失败，不发送到外部。
export function validEvent(input: unknown, operation: string): input is EventPayload {
  if (!input || typeof input !== 'object' || !Object.hasOwn(templates, operation)) return false
  const event = input as Partial<EventPayload>
  return event.version === 1 && event.eventType === operation && uuid(event.eventId) &&
    uuid(event.workspaceId) && uuid(event.aggregateId) && Number.isSafeInteger(event.occurredAt) &&
    event.occurredAt! >= 0 && event.occurredAt! <= 8.64e15
}

function language(value?: string) {
  if (/^zh(?:-CN)?$/i.test(value ?? '')) return 'zh'
  if (/^en(?:-US)?$/i.test(value ?? '')) return 'en'
}
function panel(origin: string | undefined, zh: boolean, section: string) {
  if (!origin || !URL.canParse(origin)) return
  const url = new URL(origin)
  if (url.protocol !== 'https:' || url.username || url.password) return
  return url.origin + (zh ? '/zh' : '') + '/admin/' + section
}

export function notificationMessage(job: Delivery, env: Settings) {
  const dest = job.channel === 'wecom' ? env.WECOM_LOCALE : job.channel === 'lark' ? env.LARK_LOCALE : job.channel === 'feishu' ? env.FEISHU_LOCALE : env.TELEGRAM_LOCALE
  const zh = (language(dest) ?? language(env.NOTIFY_LOCALE) ?? 'en') === 'zh'
  const event = job.payload
  const template = Object.hasOwn(templates, job.operation) ? templates[job.operation as keyof typeof templates] :
    ['Site notification', '站点通知', 'Record', '记录', 'deliveries']
  const title = product.brand + ' · ' + template[zh ? 1 : 0]
  const lines: string[] = []
  const label = (en: string, cn: string, value: string) => lines.push((zh ? cn + '：' : en + ': ') + value)
  const f = safeFacts(event.facts)
  if (f.amount !== undefined && f.currency) label('Amount', '金额', f.currency + ' ' + (f.amount / 100).toFixed(2))
  if (uuid(event.aggregateId)) label(template[2], template[3], event.aggregateId)
  if (f.orderId && f.orderId !== event.aggregateId) label('Order', '订单', f.orderId)
  if (f.actorId) {
    const who = f.actorRole === 'agent' ? ['Agent', '代理'] : f.actorRole === 'support' ? ['Support agent', '客服'] :
      f.actorRole === 'customer' ? ['Customer', '客户'] : ['Account', '账户']
    label(who[0], who[1], f.actorId)
  } else if (f.actorRole === 'agent') label('Reply by', '回复来源', zh ? '代理' : 'Agent')
  if (f.provider) label('Payment channel', '支付渠道', providers[f.provider])
  const at = new Date(event.occurredAt)
  if (Number.isFinite(at.getTime())) label('Time', '时间', at.toISOString())
  const id = event.eventId
  if (uuid(id)) label('Event', '事件', id)
  const url = panel(env.APP_URL, zh, template[4])
  return { title, lines, locale: zh ? 'zh_cn' : 'en_us', link: url ? { text: zh ? '前往管理后台' : 'Open in admin', url } : undefined }
}

const html = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export function notificationPayload(job: Delivery, env: Settings) {
  const { title, lines, locale, link } = notificationMessage(job, env)
  if (job.channel === 'feishu' || job.channel === 'lark') {
    const content = lines.map(text => [{ tag: 'text', text }] as { tag: 'text' | 'a'; text: string; href?: string }[])
    if (link) content.push([{ tag: 'a', text: link.text, href: link.url }])
    return { msg_type: 'post', content: { post: { [locale]: { title, content } } } }
  }
  if (job.channel === 'wecom') {
    // 企业微信的标题包含项目配置的品牌，按 Markdown 纯文本显示。
    const href = link?.url.replace(/[()]/g, char => char === '(' ? '%28' : '%29')
    const heading = title.replace(/[\\*_<>{}\[\]\x60]/g, char => '\\' + char)
    const content = ['**' + heading + '**', ...lines.map(line => '> ' + line), ...(link ? ['[' + link.text + '](' + href + ')'] : [])].join('\n')
    return { msgtype: 'markdown', markdown: { content } }
  }
  const text = ['<b>' + html(title) + '</b>', ...lines.map(html),
    ...(link ? ['<a href="' + html(link.url) + '">' + html(link.text) + '</a>'] : [])].join('\n')
  return { chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }
}

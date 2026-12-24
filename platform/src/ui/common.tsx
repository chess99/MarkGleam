import { createContext, useContext, lazy, Suspense, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { historySize, type ConversationSummary } from '../domain/model'
import { visible } from './routes'
import { Link } from '@tanstack/react-router'
import { Check, Clipboard, LoaderCircle } from 'lucide-react'
import { Button, buttonVariants } from '../components/ui/button'
import { Badge } from '../components/ui/feedback'
import { pageStyle, titleStyle } from '../components/blocks/document-page'
const AppDialog = lazy(() => import('../components/blocks/app-dialog'))

export type User = {
  accessLevel?: 'lifetime' | 'member' | 'trial' | 'free' | 'disabled'
  avatarId?: string
  id: string
  email: string
  name: string
  role: string
  disabledAt?: number
  verified: boolean
  createdAt: number
}
export type Task = {
  id: string
  chatModel?: string
  kind: 'image' | 'text' | 'music' | 'video'
  provider?: string
  prompt: string
  style?: string
  status: string
  progress?: string
  output?: string
  error?: string
  createdAt: number
  cost: number
}
export type Plan = {
  enabled: boolean
  cnyPrice?: number
  id: string
  name: string
  price: number
  credits: number
  interval: string
}
export type Entry = { email?: string; userName?: string; id: string; userId: string; status: string; createdAt: number }
export type Order = Entry & {
  amount: number
  paidAt?: number
  refundedAt?: number
  planName?: string
  credits: number
  interval: string
  currency?: 'USD' | 'CNY'
  paymentProvider?: string
  paymentProcessing?: boolean
  paymentMode?: "pc" | "h5"
  cnyPrice?: number
  planId: string
  manualRenewal?: boolean
}
export type Ticket = Entry & { hasEarlier?: boolean; subject: string; messages: { userId: string; createdAt: number; body: string }[] }
export type Agent = Entry & {serviceAccountId?:string; keyPrefix?:string; lastUsedAt?:number; credentialVersion?: number; name: string; scopes: string[]; expiresAt: number; revokedAt?: number }
export type Submission = Entry & { title: string; url: string; body: string; orderId: string; cover?: string; reviewNote?: string; reviewVersion?: number }
export type Withdrawal = Entry & { account: string; amount: number; transferReference?: string }
export type Timeline = Entry & { body: string; context?: { kind:string; resourceId?:string } }
export type Post = { category?: string; id: string; title: string; slug: string; createdAt: number; updatedAt: number }
export type Summary = Post & { excerpt: string; cover?: string }
export type PostsPage = { items: Summary[]; categories: string[]; total: number }
export type ShowcaseItem = { cover?: string; id: string; title: string; url: string; body: string; createdAt: number }
export type ShowcasePage = { total: number; items: ShowcaseItem[] }
export type ArticleData = Post & { cover?: string; body: string; related: Summary[] }
type Lists = {
  conversations: ConversationSummary[]
  ledger: { id: string; createdAt: number; amount: number; reason: string; type: string }[]
  tasks: Task[]
  notifications: { id: string; createdAt: number; title: string; body?: string; read: boolean }[]
  orders: Order[]
  tickets: Ticket[]
  submissions: Omit<Submission, 'body'>[]
  withdrawals: Withdrawal[]
  timeline: Timeline[]
}
export type Delivery = {
  id: string
  channel: string
  operation: string
  status: string
  attempts: number
  createdAt: number
  nextAt: number
  lastError?: string
}
export type Approval = Entry & { agentId: string; agentName: string; operation: string; input: unknown; quote?: object }
export type Audit = Entry & { targetId?:string;status?:string;durationMs?:number; operation: string; agentId?: string }
export type RedeemCode = {
  disabledAt?: number
  creditDays?: number
  planId?: string
  memberDays?: number
  code: string
  amount: number
  used: number
  limit: number
  expiresAt: number
}
export type State = {
  site: import('../contracts/site-presentation').PublicSite
  permissions?: string[]
  providers: {
    cnyPrices?: Record<string, number>
    payments: string[]
    creemOneTimePlans?: string[]
    creemAutoPlans?: string[]
    stripeAuto: boolean
    replicate?: string[]
    chatModels?: string[]
    models: string[]
    imageProviders?: string[]
    images: boolean
  }
  user: User | null
  sandbox: boolean
  account?: {hasPassword:boolean; providers:string[]}
  accountMail: 'sandbox' | 'configured' | 'unavailable'
  oauth: string[]
  registration?: 'open' | 'invite'
  googleOneTapClient?: string
  agents: Agent[]
  admin?: {
    listPageSize?: number
    auth?: { invitations?: boolean; resetPassword?: boolean }
    settings?: { fields: import('./SiteSettings').SiteField[] }
    roles?: import('./Roles').Role[]
  }
  data: Lists & {
    lifetimeOrder?: Order | null
    plans: Plan[]
    signupCredits: number
    signupDays: number
    membership: {
      id: string
      planId: string
      name: string
      credits: number
      createdAt: number
      expiresAt: number
      status: string
      source: 'gift' | 'code' | 'trial'
    } | null
    balance: number
    reserved: number
    subscription: {
      planId: string
      provider?: string
      automatic: boolean
      cancelRequested: boolean
      status: string
      expiresAt: number
    } | null
    hasMore: Record<keyof Lists, boolean>
    costs: Record<Task['kind'], number>
    referralCode: string
    affiliate: {
      frozen: number
      policy: { basisPoints: number; mode: string; firstN: number; freezeDays: number; minimum: number }
      invited: number
      available: number
      pending: number
      paid: number
    }
    submissionPrice: number
    showcase: ShowcaseItem[]
    admin?: {
      plans: Plan[]
      overview: {
        days: { date: string; accounts: number; orders: number }[]
        tickets: number
        approvals: number
        submissions: number
        withdrawals: number
        deliveries: number
      }
      funnel: Record<string, number>
    }
  }
}
export type Result = {
  evidence?: 'configuration'
  id?: string
  qr?: string
  pending?: boolean
  status?: string
  error?: string
  url?: string
  token?: string
  orderId?: string
  order?: Order
  taskId?: string
  code?: string
  codes?: string[]
  mailAccepted?: boolean
  previewCode?: string
  previewUrl?: string
  invite?: string
  items?: { id:string; invite:string; expiresAt:number }[]
  expiresAt?: number
}
type Ui = {
  state: State
  en: boolean
  t: (zh: string, en: string) => string
  go: (path: string) => void
  run: (name: string, params?: object, then?: (result: Result) => void) => Promise<void>
  busy: boolean
  refresh: () => Promise<void>
  pay: (orderId: string, order?: Order) => void
  initialPosts?: PostsPage
  initialShowcase?: ShowcasePage
  origin: string
  article: Remote<ArticleData>
  notify: (message: string) => void
  toast: string
  path: string
  login: (redirect?: string) => void
  previewUrl: string
  setPreviewUrl: (url: string) => void
}
export const Context = createContext<Ui | null>(null)
export const useUi = () => useContext(Context)!
export const money = (n: number, currency?: 'USD' | 'CNY') =>
  (currency === 'CNY' ? '¥' : '$') + (n / 100).toFixed(n % 100 === 0 ? 0 : 2)
export const domestic = (key: string) => key === 'wechat' || key === 'alipay'

// 按商品选择可用渠道。已开始结账的订单沿用原渠道，不能用新商品映射替换它。
export function paymentOptions(
  providers: State['providers'],
  sandbox: boolean,
  item: Pick<Plan, 'id' | 'interval' | 'price' | 'cnyPrice'> | Order,
  prepaid = false,
) {
  const order = 'planId' in item ? item : undefined
  const planId = order?.planId ?? item.id
  const usdPrice = 'price' in item ? item.price : item.amount
  if (sandbox) return { channels: [], price: money(usdPrice) }
  const channels = (providers.payments ?? []).filter(key => {
    if (order?.paymentProvider && order.paymentProvider !== key) return false
    if (domestic(key)) return !!item.cnyPrice
    if (key !== 'creem' || order?.paymentProvider === key) return true
    return providers.creemOneTimePlans?.includes(planId) ||
      (item.interval !== 'once' && !prepaid && !order?.manualRenewal && providers.creemAutoPlans?.includes(planId))
  })
  const prices = []
  if (channels.some(key => !domestic(key))) prices.push(money(usdPrice))
  if (item.cnyPrice && channels.some(domestic)) prices.push(money(item.cnyPrice, 'CNY'))
  return { channels, price: prices.join(' / ') }
}

const locale = () => typeof document === 'undefined' ? 'zh-CN' : document.documentElement.lang
export const date = (time: number) => new Date(time).toLocaleDateString(locale())
export const stamp = (time: number) => new Date(time).toLocaleString(locale())
export const statusNames: Record<string, string> = {
  ending: '已取消续费，本期有效',
  grant: '发放', reserve: '预占', consume: '结算', release: '解冻', expire: '到期', refund: '退款扣回', revoke: '撤销',
  verified: '已验证',
  disabled: '已停用',
  revoked: '已撤销',
  user: '普通用户',
  admin: '管理员',
  unverified: '未验证',
  sent: '已送达',
  unpaid: '待付款',
  pending: '待处理',
  paid: '已付款',
  refunded: '已退款',
  open: '进行中',
  replied: '已回复',
  closed: '已关闭',
  active: '生效中',
  canceled: '已取消',
  expired: '已过期',
  succeeded: '已完成',
  failed: '未完成',
  approved: '已通过',
  rejected: '已拒绝',
  withdrawn: '已下架',
  correction: '待修改',
}
export function Status({ value }: { value: string }) {
  const { t } = useUi()
  const tone = ['succeeded','active','approved','paid','verified'].includes(value) ? 'success' : ['pending','unpaid','correction'].includes(value) ? 'accent' : ['failed','rejected'].includes(value) ? 'danger' : 'neutral'
  return <Badge className="badge" tone={tone}>{t(statusNames[value] || value, value === 'correction' ? 'Changes requested' : value)}</Badge>
}
export function Busy() {
  return <LoaderCircle className="size-[18px] animate-spin motion-reduce:animate-none" role="status" aria-label="Loading" />
}
export function Copy({ value }: { value: string }) {
  const { t, notify } = useUi()
  const [done, set] = useState(false)
  return (
    <Button type="button" variant="ghost" size="icon"
      title={t('复制', 'Copy')}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          set(true)
          setTimeout(() => set(false), 1500)
        } catch {
          notify(t('请选中文本复制', 'Select the text to copy it'))
        }
      }}
    >
      {done ? <Check /> : <Clipboard />}
    </Button>
  )
}
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const { t, toast } = useUi()
  return <Suspense fallback={<Busy />}><AppDialog title={title} closeLabel={t('关闭', 'Close')} close={close} wide={wide} message={toast}>
    {children}
  </AppDialog></Suspense>
}
export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useUi()
  return <div className="flex min-h-32 flex-wrap items-center justify-center gap-2 text-muted-foreground">{children ?? t('暂无记录', 'No records yet')}</div>
}
export function Send({
  children,
  variant = 'primary',
  disabled = false,
}: {
  children: ReactNode
  variant?: string
  disabled?: boolean
}) {
  const { busy } = useUi()
  return (
    <Button disabled={disabled || busy} variant={variant === 'dark' ? 'secondary' : 'default'} type="submit">
      {busy && <Busy />}
      {children}
    </Button>
  )
}
export function values(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>
}
export function request(path: string, data?: object, signal?: AbortSignal) {
  return sendRequest(path, JSON.stringify(data), signal)
}

// The site sends no Referer. Carry the active page language on same-origin API calls,
 // independently of browser preferences and without annotating external requests.
export function siteFetch(path:string,options:RequestInit={}) {
  if (typeof location==='undefined') return fetch(path,options)
  const url=new URL(path,location.href)
  if (url.origin!==location.origin || !url.pathname.startsWith('/api/')) return fetch(path,options)
  const headers=new Headers(options.headers)
  headers.set('X-Tenon-Language',/^\/zh(?:\/|$)/.test(location.pathname)?'zh':'en')
  return fetch(path,{...options,headers})
}

async function sendRequest(path: string, body?: string, signal?: AbortSignal) {
  const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }
  const res = await siteFetch(
    '/api/' + path,
    body ? { method: 'POST', signal, headers, body } : { cache: 'no-store', signal },
  )
  const json = await res.json()
  if (!res.ok) throw Object.assign(new Error(json.error || res.statusText), { status: res.status })
  return json
}

type Remote<T> = { value?: T; error?: Error & { status?: number }; reload: () => void }
export function useRemote<T>(path: string, input?: object, version?: unknown, delay = 0): Remote<T> {
  const [attempt, retry] = useState(0)
  const body = JSON.stringify(input)
  const key = path + ':' + body
  const [result, set] = useState<{ key: string; version: unknown; value?: T; error?: Error }>()
  useEffect(() => {
    if (!path) {
      set(undefined)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const value = await sendRequest(path, body, controller.signal)
        if (!controller.signal.aborted) set({ key, version, value })
      } catch (error) {
        if (!controller.signal.aborted) set({ key, version, error: error as Error })
      }
    }, delay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [key, path, body, version, delay, attempt])
  return { ...(result?.key === key && result.version === version ? result : {}), reload: () => retry(n => n + 1) }
}

export function Retry({ error, reload }: Pick<Remote<unknown>, 'error' | 'reload'>) {
  const { t } = useUi()
  return <Empty>{error?.message} <Button variant="outline" onClick={reload}>{t('重试', 'Retry')}</Button></Empty>
}

export function Pager({ page, turn, more, label, loading }: {
  page: number; turn: (n: number) => void; more: boolean; label: string; loading?: boolean
}) {
  const { t } = useUi()
  if (!page && !more) return null
  return (
    <nav className="pager flex items-center justify-center gap-3 py-1" aria-label={label}>
      <Button variant="outline" size="sm" disabled={!page} onClick={() => turn(page - 1)}>{t('上一页', 'Previous')}</Button>
      <small>{loading ? <Busy /> : t(`第 ${page + 1} 页`, `Page ${page + 1}`)}</small>
      <Button variant="outline" size="sm" disabled={!more || loading} onClick={() => turn(page + 1)}>{t('下一页', 'Next')}</Button>
    </nav>
  )
}

export function useHistoryPage<K extends keyof Lists>(key: K, label: string) {
  const { state } = useUi()
  const [page, turn] = useState(0)
  const initial = state.data[key]
  const fetchPage = page > 0 || key === 'notifications' || key === 'timeline' ||
    (key === 'tickets' && state.data.tickets.some(t => t.hasEarlier))
  const size = historySize
  const result = useRemote<{ items: Lists[K]; total: number }>(
    fetchPage ? 'actions/my.' + key : '', { limit: size, offset: page * size }, state,
  )
  // The inbox's activity summary is useful while its owner-scoped detail page is loading.
  const items = result.value?.items ?? (!fetchPage || (!page && key === 'timeline') ? initial : undefined)
  useEffect(() => {
    if (page && result.value && !result.value.items.length) turn(Math.max(0, Math.ceil(result.value.total / size) - 1))
  }, [page, result.value, size])
  const more = page ? (page + 1) * size < (result.value?.total ?? 0) : state.data.hasMore[key]
  const pager = (
    <>
      {result.error && <Retry {...result} />}
      {!items && !result.error && !page && <Busy />}
      <Pager label={label} page={page} turn={turn} more={more} loading={!items && !result.error} />
    </>
  )
  return { items: items ?? [] as Lists[K], pager, loading: !items, first: () => turn(0) }
}

export function Layout({ children, title, action }: { children: ReactNode; title: string; action?: ReactNode }) {
  const {
    t,
    path,
    state: { user, permissions },
  } = useUi()
  const links = [
    ['/studio', t('作品库', 'Library')], // @only ai
    ['/billing', t('账单与积分', 'Billing')], // @only billing
    ['/rewards', t('邀请奖励', 'Referrals')], // @only affiliate
    ['/support', t('支持工单', 'Support')], // @only support
    ['/account', t('账户概览', 'Overview')],
    ['/settings', t('账户设置', 'Account settings')],
    ['/keys', t('访问令牌', 'API keys')], // @only agents
    ['/inbox', t('通知', 'Inbox')],
    ...(user?.role === 'admin' || permissions?.length ? [['/admin', t('管理后台', 'Admin')]] : []),
  ].filter(([href]) => visible(href))
  return (
    <div className={pageStyle}>
      {links.some(([p]) => p === path) && (
        <nav aria-label={t('账户导航', 'Account navigation')} className="flex max-w-full gap-1 overflow-auto p-1">
          {links.map(([p, label]) => (
            <Link key={p} to={p} aria-current={path === p ? 'page' : undefined} className={buttonVariants({variant:'ghost',size:'sm',className:'aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:shadow-paper'})}>
              {label}
            </Link>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className={titleStyle}>{title}</h1>
        {action}
      </div>
      {children}
    </div>
  )
}

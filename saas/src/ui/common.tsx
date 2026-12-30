import { createContext, useContext, lazy, Suspense, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useHydrated } from '@tanstack/react-router'
import type { Order } from '../modules/billing/ui/orders'
import type { PostsPage } from '../modules/content/domain/model'
import type { ShowcasePage } from '../modules/showcase/domain/model'
import type { HistoryKey } from '../domain/query'
import { historySize } from '../contracts/pagination'
import { Check, Clipboard, LoaderCircle } from 'lucide-react'
import { Button } from '../components/ui/button'
import { Badge } from '../components/ui/feedback'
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
export type Entry = { email?: string; userName?: string; id: string; userId: string; status: string; createdAt: number }
export type Timeline = import('../domain/model').DomainState['timeline'][number] & { userName?: string }
// 首屏只含通知和动态摘要，分页接口还会提供正文和事件上下文。
type Data = State['data']
type Lists = Required<Pick<Data, Exclude<HistoryKey, 'notifications' | 'timeline'> | 'conversations'>> & {
  timeline: Omit<Timeline, 'userId'>[]
  notifications: (Data['notifications'][number] & {body?: string})[]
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
export type Audit = Entry & { targetId?:string;status?:string;durationMs?:number; operation: string; agentId?: string }
export type State = import('../ssr').SessionState
export type Result = {
  revision?: number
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
  pending: ReadonlySet<string>
  refresh: () => Promise<void>
  pay: (orderId: string, order?: Order) => void
  initialPosts?: PostsPage
  initialShowcase?: ShowcasePage
  origin: string
  notify: (message: string) => void
  toast: string
  path: string
  login: (redirect?: string) => void
  previewUrl: string
  setPreviewUrl: (url: string) => void
}
export const Context = createContext<Ui | null>(null)
export function useUi(...operations: string[]) {
  const ui = useContext(Context)!
  const busy = operations.some(name => name.endsWith('/')
    ? [...ui.pending].some(action => action.startsWith(name))
    : ui.pending.has(name))
  return { ...ui, busy }
}
export const money = (n: number, currency?: 'USD' | 'CNY') =>
  (currency === 'CNY' ? '¥' : '$') + (n / 100).toFixed(n % 100 === 0 ? 0 : 2)
function LocalTime({ time, dateOnly = false }: { time: number; dateOnly?: boolean }) {
  const { en } = useUi()
  const local = useHydrated()
  const value = new Date(time)
  if (!local) return value.toISOString().slice(0, dateOnly ? 10 : 19).replace('T', ' ') + (dateOnly ? '' : ' UTC')
  return dateOnly ? value.toLocaleDateString(en ? 'en' : 'zh-CN') : value.toLocaleString(en ? 'en' : 'zh-CN')
}
export const date = (time: number) => <LocalTime time={time} dateOnly />
export const stamp = (time: number) => <LocalTime time={time} />
const statuses: Record<string, [string, string]> = {
  ending: ['已取消续费，本期有效', 'Renewal canceled, access remains active'],
  grant: ['发放', 'Credits granted'], reserve: ['预占', 'Reserved'], consume: ['结算', 'Spent'],
  release: ['解冻', 'Released'], expire: ['到期', 'Credits expired'], refund: ['退款扣回', 'Refund reversal'],
  revoke: ['撤销', 'Revoked'], verified: ['已验证', 'Verified'], disabled: ['已停用', 'Disabled'],
  revoked: ['已撤销', 'Revoked'], user: ['普通用户', 'User'], admin: ['管理员', 'Administrator'],
  unverified: ['未验证', 'Unverified'], sent: ['已送达', 'Delivered'], unpaid: ['待付款', 'Awaiting payment'],
  pending: ['待处理', 'Pending'], paid: ['已付款', 'Paid'], refunded: ['已退款', 'Refunded'],
  open: ['进行中', 'Open'], replied: ['已回复', 'Replied'], closed: ['已关闭', 'Closed'],
  active: ['生效中', 'Active'], canceled: ['已取消', 'Canceled'], expired: ['已过期', 'Expired'],
  succeeded: ['已完成', 'Completed'], failed: ['未完成', 'Failed'], approved: ['已通过', 'Approved'],
  rejected: ['已拒绝', 'Rejected'], withdrawn: ['已下架', 'Withdrawn'], correction: ['待修改', 'Changes requested'],
  paused: ['已暂停', 'Paused'], draft: ['草稿', 'Draft'], archived: ['已归档', 'Archived'],
}
export function statusLabel(value: string, translate: Ui['t']) {
  return Object.hasOwn(statuses, value) ? translate(...statuses[value]) : value
}
export function Status({ value }: { value: string }) {
  const { t } = useUi()
  const tone = ['succeeded','active','approved','paid','verified'].includes(value) ? 'success' : ['pending','unpaid','correction'].includes(value) ? 'accent' : ['failed','rejected'].includes(value) ? 'danger' : 'neutral'
  return <Badge className="badge" tone={tone}>{statusLabel(value, t)}</Badge>
}
export function Busy() {
  return <LoaderCircle className="size-[18px] animate-spin motion-reduce:animate-none" role="status" aria-label="Loading" />
}
export function ModalLoading() {
  return <div className="fixed inset-0 z-40 grid place-items-center bg-black/35 backdrop-blur-[4px]"><Busy /></div>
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
  return <Suspense fallback={<ModalLoading />}><AppDialog title={title} closeLabel={t('关闭', 'Close')} close={close} wide={wide} message={toast}>
    {children}
  </AppDialog></Suspense>
}
export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useUi()
  return <div className="flex min-h-32 flex-wrap items-center justify-center gap-2 text-muted-foreground">{children ?? t('暂无记录', 'No records yet')}</div>
}
export function Send({
  operation,
  children,
  variant = 'primary',
  disabled = false,
}: {
  operation?: string
  children: ReactNode
  variant?: string
  disabled?: boolean
}) {
  const { busy } = useUi(operation ?? '')
  return (
    <Button className="relative" disabled={disabled || busy} aria-busy={busy} variant={variant === 'dark' ? 'secondary' : 'default'} type="submit">
      <span className={'inline-flex items-center justify-center gap-2' + (busy ? ' opacity-0' : '')}>{children}</span>
      {busy && <LoaderCircle aria-hidden="true" className="absolute size-[18px] animate-spin motion-reduce:animate-none" />}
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
    <nav className="pager flex items-center justify-center gap-3 py-1" aria-label={label} aria-busy={loading}>
      <Button variant="outline" size="sm" disabled={!page || loading} onClick={() => turn(page - 1)}>{t('上一页', 'Previous')}</Button>
      <small className="grid min-w-[7ch] place-items-center tabular-nums">
        <span className={loading ? 'invisible' : undefined}>{t(`第 ${page + 1} 页`, `Page ${page + 1}`)}</span>
        {loading && <span className="absolute"><Busy /></span>}
      </small>
      <Button variant="outline" size="sm" disabled={!more || loading} onClick={() => turn(page + 1)}>{t('下一页', 'Next')}</Button>
    </nav>
  )
}

export function useHistoryPage<K extends keyof Lists>(key: K, label: string) {
  const { state } = useUi()
  const [{page, previous}, select] = useState<{page: number; previous?: {state: State; key: K; items: Lists[K]}}>({page: 0})
  const initial: Partial<Lists> = state.data
  const fetchPage = page > 0 || key === 'notifications' || key === 'timeline' ||
    (key === 'tickets' && state.data.tickets?.some(t => t.hasEarlier))
  const size = historySize
  const result = useRemote<{ items: Lists[K]; total: number }>(
    fetchPage ? 'actions/my.' + key : '', { limit: size, offset: page * size }, state,
  )
  // The inbox's activity summary is useful while its owner-scoped detail page is loading.
  const items = result.value?.items ?? (!fetchPage || (!page && key === 'timeline') ? initial[key] : undefined)
  // 仅在同一会话快照内翻页时保留当前记录。刷新、切换身份或读取失败后不复用。
  const pending = !items && !result.error
  const visible = items ?? (pending && previous?.state === state && previous.key === key ? previous.items : undefined)
  function turn(next: number) {
    select({page: next, previous: items ? {state, key, items} : undefined})
  }
  useEffect(() => {
    if (page && result.value && !result.value.items.length) select({page: Math.max(0, Math.ceil(result.value.total / size) - 1)})
  }, [page, result.value, size])
  const more = page ? (page + 1) * size < (result.value?.total ?? 0) : state.data.hasMore[key]
  const pager = (
    <>
      {result.error && <Retry {...result} />}
      {!visible && pending && <Empty><Busy /></Empty>}
      <Pager label={label} page={page} turn={turn} more={more} loading={pending} />
    </>
  )
  return { items: visible ?? [], pager, loading: !items, first: () => select({page: 0}) }
}

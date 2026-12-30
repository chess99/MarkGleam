import { projectLists } from '../contracts/capabilities.ts'
import { siteFetch } from './common'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { Table as DataTable,TableHeader,TableBody,TableRow,TableHead,TableCell } from '../components/ui/table'
import { Input } from '../components/ui/input'
import { adminStyle as ui, AdminButton, AdminSelect } from '../components/blocks/admin-controls'
import { useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { Busy, Empty, statusLabel, useUi } from './common'

type Local<T> = { rows: T[]; search: (item: T) => string; status?: (item: T) => string }
export type ProjectList = string & { readonly projectList: unique symbol }
export function projectList(name:string): ProjectList {
  if (!projectLists.has(name)) throw Error('未登记的项目列表 ' + name)
  return name as ProjectList
}

type Remote = {
  operation:
    | ProjectList
    | 'admin.accounts'
    | 'admin.activity'
    | 'admin.roles'
    | 'submission.list'
    | 'affiliate.applications' | 'affiliate.lines' | 'affiliate.myLines'
    | 'affiliate.withdrawals'
    | 'redeem.list'
    | 'redeem.campaigns'
    | 'redeem.campaignClaims' | 'redeem.codeClaims'
    | 'approval.list'
    | 'audit.list'
    | 'delivery.list'
    | 'agent.list'
    | 'post.list'
    | 'billing.promotions'
    | 'billing.plans'
    | 'admin.users'
    | 'admin.timeline'
    | 'ai.tasks'
    | 'ticket.list'
    | 'my.rights'
    | 'billing.rights'
    | 'billing.creditLedger'
    | 'billing.subscriptions'
    | 'billing.orders'
    | 'billing.payments'
    | 'billing.refunds'
  filters?: Record<string, string | number | boolean>
  onCategories?: (categories: string[]) => void
  roleId?: string
  userId?: string
  campaignId?: string
  code?: string
}
type Page<T> = { items: T[]; total: number }
type Table<T> = (Local<T> | Remote) & {
  empty?: ReactNode
  labels?: string[]
  placeholder?: string
  render: (page: T[]) => ReactNode
  pageSize?: number
  initial?: string
}

// 列表只允许调用只读操作。切换查询时取消前一次请求，避免旧页面覆盖新筛选。
export function AdminList<T>(props: Table<T>) {
  const { t, state } = useUi()
  const operation = 'operation' in props ? props.operation : undefined
  const location = useLocation({ select:l=>({path:l.pathname,query:l.searchStr}) })
  const navigate = useNavigate()
  const admin = /^\/(?:zh\/)?admin(?:\/|$)/.test(location.path) && !!operation
  const url = new URLSearchParams(location.query)
  const field = (part:string)=>operation+'.'+part
  const [localQuery, search] = useState(''),
    [localStatus, filter] = useState(props.initial ?? ''),
    [localPage, turn] = useState(0)
  const q=admin ? (url.get(field('q')) ?? '').slice(0,254) : localQuery
  const rawStatus=admin ? (url.get(field('status')) ?? props.initial ?? '') : localStatus
  const status=props.labels?.includes(rawStatus) ? rawStatus : ''
  const n=Number(url.get(field('page')))
  const page=admin ? (Number.isSafeInteger(n) && n>0 ? Math.min(n,10000) : 0) : localPage
  function update(next:{q?:string;status?:string;page?:number}){
    if(!admin){
      if(next.q!==undefined) search(next.q)
      if(next.status!==undefined) filter(next.status)
      if(next.page!==undefined) turn(next.page)
      return
    }
    const query = Object.fromEntries(url)
    for (const [part, value] of Object.entries(next)) {
      if (value || (part === 'status' && props.initial)) query[field(part)] = String(value)
      else delete query[field(part)]
    }
    void navigate({ to: location.path, replace: true, resetScroll: false, hash: true, search: query })
  }
  const [result, set] = useState<{
    state: typeof state; scope: string; query: string; page: number; data?: Page<T>; error?: string
  }>()
  const [retry, repeat] = useState(0)
  const size = props.pageSize ?? state.admin?.listPageSize ?? 10
  const userId = 'operation' in props ? props.userId : undefined
  const onCategories = 'operation' in props ? props.onCategories : undefined
  const campaignId = 'operation' in props ? props.campaignId : undefined
  const code = 'operation' in props ? props.code : undefined
  const roleId = 'operation' in props ? props.roleId : undefined
  const filters = 'filters' in props && props.filters ? JSON.stringify(props.filters) : '{}'
  const key = q.trim().toLocaleLowerCase()
  // 只在同一会话和同一对象内保留上页布局，切换用户或权限后不展示旧数据。
  const scope = JSON.stringify([operation, userId, roleId, campaignId, code, filters])
  const query = JSON.stringify([key, status, size, page, retry])
  const snapshot = result?.state === state && result.scope === scope ? result : undefined
  const loading = !!operation && snapshot?.query !== query
  const remote = snapshot?.data
  const error = !loading && snapshot?.error
  useEffect(() => {
    if (!operation) return
    const controller = new AbortController()
    const timer = setTimeout(
      async () => {
        try {
          const response = await siteFetch('/api/actions/' + operation, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({
              ...JSON.parse(filters),
              query: key || undefined,
              status: status || undefined,
              userId,
              roleId,
              campaignId,
              code,
              limit: size,
              offset: page * size,
            }),
            signal: controller.signal,
          })
          const json = await response.json()
          if (!response.ok) throw Error(json.error || response.statusText || String(response.status))
          if (!controller.signal.aborted) {
            set({ state, scope, query, page, data: json })
            if (json.categories) onCategories?.(json.categories)
          }
        } catch (err) {
          if (!controller.signal.aborted) set({ state, scope, query, page, error: (err as Error).message })
        }
      },
      key ? 225 : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [operation, key, status, userId, roleId, campaignId, code, filters, size, page, state, scope, query, onCategories])
  const filtered =
    'rows' in props
      ? props.rows.filter(
          (item) =>
            (!key || props.search(item).toLocaleLowerCase().includes(key)) &&
            (!status || props.status?.(item) === status),
        )
      : undefined
  const items = filtered?.slice(page * size, (page + 1) * size) ?? remote?.items
  const total = filtered?.length ?? remote?.total
  const last = Math.max(0, Math.ceil((total ?? 0) / size) - 1)
  const shownPage = snapshot?.page ?? page
  useEffect(() => {
    if (!loading && total !== undefined && page > last) update({page:last})
  }, [page, last, total, loading])
  if (!loading && !error && items?.length === 0 && !total && !q && !status && props.empty) return <>{props.empty}</>
  const options = props.labels && [{value:'',label:t('全部状态','All statuses')}, ...props.labels.map(v => ({value:v,label:statusLabel(v, t)}))]
  return (
    <section className="records min-w-0 rounded-card border border-border bg-card" aria-busy={loading}>
      {(props.placeholder || props.labels) && (
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4 max-[680px]:grid">
          {props.placeholder && (
            <label className="relative flex min-w-0 flex-1 items-center">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 size-4 text-muted-foreground"/>
              <Input className="pl-9"
                type="search"
                aria-label={props.placeholder}
                placeholder={props.placeholder}
                maxLength={254}
                value={q}
                onChange={(e) => {
                  update({q:e.target.value,page:0})
                }}
              />
            </label>
          )}
          {options && (
            <div className="grid min-w-0 [&>*]:col-start-1 [&>*]:row-start-1">
              {/* 让最长的状态决定筛选器宽度，选中短标签时搜索框不伸缩。 */}
              {options.map(option => <span key={option.value} aria-hidden data-label={option.label}
                className="invisible px-7 text-sm before:content-[attr(data-label)]" />)}
              <AdminSelect hideLabel label={t('筛选状态', 'Filter status')} value={status} options={options}
                onChange={next => { update({status:next,page:0}) }}/>
            </div>
          )}
        </div>
      )}
      {error ? (
        <Empty>
          <div className={ui.stack} role="alert">
            {error}
            <AdminButton onClick={() => repeat(retry + 1)}>{t('重试', 'Retry')}</AdminButton>
          </div>
        </Empty>
      ) : items?.length ? (
        <div className="relative">
          <div inert={loading} className="motion-safe:transition-opacity inert:opacity-50 [&>.list]:px-4 [&>.list]:py-1">
            {props.render(items)}
          </div>
          {loading && <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="rounded-full bg-card p-2 shadow-paper"><Busy /></span>
          </div>}
        </div>
      ) : loading ? (
        <Empty><Busy /></Empty>
      ) : (
        <Empty>
          {q || status ? (
            <AdminButton
              onClick={() => {
                update({status:'',q:'',page:0})
              }}
            >
              {t('暂无匹配记录，清除筛选', 'No matches. Clear filters')}
            </AdminButton>
          ) : undefined}
        </Empty>
      )}
      {!error && (admin || last > 0) && (
        <div className="pager flex min-h-10 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 text-sm">
          {total !== undefined && <small className={ui.note} role="status">{t('共 ' + total + ' 条', total === 1 ? '1 record' : total + ' records')}</small>}
          {last > 0 && <div className={ui.group + ' tabular-nums'}>
            <AdminButton
              variant="ghost" size="icon"
              title={t('上一页', 'Previous page')}
              disabled={loading || !page}
              onClick={() => update({page:page-1})}
            >
              <ChevronLeft />
            </AdminButton>
            {shownPage + 1} / {last + 1}
            <AdminButton
              variant="ghost" size="icon"
              title={t('下一页', 'Next page')}
              disabled={loading || page >= last}
              onClick={() => update({page:page+1})}
            >
              <ChevronRight />
            </AdminButton>
          </div>}
        </div>
      )}
    </section>
  )
}
export function Table({ columns, rows }: { columns: string[]; rows: ReactNode[][] }) {
  return (
    <DataTable className="max-[680px]:block">
      <TableHeader className="max-[680px]:sr-only"><TableRow>
        {columns.map(column => <TableHead key={column}>{column}</TableHead>)}
      </TableRow></TableHeader>
      <TableBody className="max-[680px]:block">
        {rows.map((items, i) => <TableRow key={i} className="hover:bg-muted/50 max-[680px]:grid max-[680px]:gap-1 max-[680px]:px-4 max-[680px]:py-3">
          {items.map((value, k) => <TableCell key={k} className="max-[680px]:grid max-[680px]:grid-cols-[minmax(62px,25%)_minmax(0,1fr)] max-[680px]:items-start max-[680px]:gap-2 max-[680px]:px-0 max-[680px]:py-1">
            <span aria-hidden="true" className="text-xs text-muted-foreground min-[681px]:hidden">{columns[k]}</span>
            <div className="min-w-0">{value}</div>
          </TableCell>)}
        </TableRow>)}
      </TableBody>
    </DataTable>
  )
}

import { adminStyle as ui, AdminButton, AdminDialog } from '../components/blocks/admin-controls'
import { uiModules } from './routes'
import { adminNavigation, adminPath } from './admin-navigation'
import { Suspense, useState, type ReactNode } from 'react'
import { Link, useNavigate } from './navigation'
import { MissingPage } from './Content'
import { useHydrated, useLocation } from '@tanstack/react-router'
import { ClientControls } from '../components/blocks/client-controls'
import {
  ArrowRight,
  CircleDollarSign,
  PanelLeft,
  Receipt,
  RefreshCw,
  Users,
  Workflow,
} from 'lucide-react'
import { enabled, product } from '../product'
import { PresentationSettings } from './PresentationSettings'
import { SiteSettings } from './SiteSettings'
import { Invitations } from './Invitations'
import { Roles, TeamUsers, TeamHistory } from './Roles'
import { AdminList } from './AdminList'
import { History, People, UserDetails } from './AdminPeople'
import { Busy, Retry, Status, stamp, useRemote, useUi } from './common'
import type { Audit, Delivery, Timeline } from './common'

type Choose = (id: string, status?: string) => void

function HealthBanner({choose}:{choose?:Choose}) {
  const { t,state }=useUi()
  const health=useRemote<{
    status:'attention'|'ok'; checkedAt:number; alerts:string[]
    sales?: {pendingOrders:number; activeSubscriptions:number; refundsToReview:number; pendingTasks:number; pendingApprovals:number}
  }>('actions/site.health',{},state)
  if(health.error) return <Retry {...health} />
  if(!health.value) return <div className="grid min-h-12 place-items-center rounded-card border border-border bg-card"><Busy /></div>
  const { sales, alerts } = health.value
  const renewals = !product.lifetime || !!sales?.activeSubscriptions
  return <>
    {sales && <section className="grid gap-3 rounded-card border border-mark bg-card p-5">
      <h2 className="text-lg font-semibold">{t('新订单已暂停','New orders paused')}</h2>
      <p className="text-sm text-muted-foreground">
        {t('已有订单仍可支付。','Existing orders can still be paid.')}
        {renewals && t('渠道自动续费仍会继续。',' Automatic renewals continue at the payment provider.')}
      </p>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
        {[
          [t('待付款','Awaiting payment'),sales.pendingOrders],
          ...(renewals ? [[t('有效订阅','Active subscriptions'),sales.activeSubscriptions]] : []),
          [t('退款待核对','Refunds to review'),sales.refundsToReview],
          ...(enabled('ai') || sales.pendingTasks ? [[t('进行中任务','Pending tasks'),sales.pendingTasks]] : []),
          ...(enabled('agents') || sales.pendingApprovals ? [[t('待审批','Pending approvals'),sales.pendingApprovals]] : []),
        ].map(([name,count]) => <div key={name}><dt className="text-sm text-muted-foreground">{name}</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums">{count}</dd></div>)}
      </dl>
    </section>}
    <div role="status" className={'flex flex-wrap items-center justify-between gap-2 rounded-card border px-4 py-3 '+
      (health.value.status==='ok' ? 'border-border bg-card' : 'border-mark bg-muted')}>
      <strong>{health.value.status==='ok' ? t('站点运行正常','Site healthy') : t('有后台队列需要检查','A background queue needs attention')}</strong>
      {choose && alerts.includes('review_failed_notifications') &&
        <AdminButton variant="ghost" onClick={()=>choose('deliveries','failed')}>{t('查看投递失败记录','Review failed deliveries')}</AdminButton>}
      {choose && alerts.some(alert => alert !== 'review_failed_notifications') &&
        <AdminButton variant="ghost" onClick={()=>choose('services')}>{t('查看服务','Open services')}</AdminButton>}
      <span className="text-sm text-muted-foreground">{stamp(health.value.checkedAt)}</span>
    </div>
  </>
}

function Overview({ choose }: { choose: Choose }) {
  const {
    t,
    state: { data },
  } = useUi()
  const [person, inspect] = useState('')

  const { overview, funnel } = data.admin!
  if (!overview || !funnel) return <Busy />
  const metrics = [
    [t('注册用户', 'Registered'), funnel.registered, Users, 'users'],
    ...(enabled('ai') ? [[t('已创作用户', 'Creators'), funnel.generated, Workflow, 'tasks'] as const] : []),
    ...(enabled('billing')
      ? ([
          [t('下单用户', 'Ordered'), funnel.checkout, Receipt, 'orders'],
          [t('付费用户', 'Paying users'), funnel.paid, CircleDollarSign, 'payments'],
        ] as const)
      : []),
  ] as const
  const queue = [
    ...(enabled('support') ? [[t('等待客服的工单', 'Tickets awaiting support'), overview.tickets, 'tickets', 'open'] as const] : []),
    ...(enabled('agents') ? [[t('待审批请求', 'Pending approvals'), overview.approvals, 'approvals', 'pending'] as const] : []),
    ...(enabled('showcase') ? [[t('待审投稿', 'Submissions'), overview.submissions, 'submissions', 'pending'] as const] : []),
    ...(enabled('affiliate') ? [[t('待处理提现', 'Payouts'), overview.withdrawals, 'affiliate', 'pending'] as const] : []),
    [t('投递失败', 'Failed deliveries'), overview.deliveries, 'deliveries', 'failed'],
  ] as const
  const { days } = overview
  const scale = Math.max(1, ...days.map((d) => Math.max(d.accounts, d.orders)))
  return (
    <>
      <HealthBanner choose={choose} />
      <div className={'grid gap-3 ' + (metrics.length === 3 ? 'grid-cols-3' : 'grid-cols-[repeat(auto-fit,minmax(min(100%,155px),1fr))]')}>
        {metrics.map(([title, n, Icon, id]) => (
          <AdminButton className="min-w-0 flex-col items-start gap-2 rounded-card px-5 py-4 text-left whitespace-normal hover:border-mark max-sm:px-2.5 max-sm:py-3" onClick={() => choose(id)} key={id}>
            <small className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon className="text-accent-foreground max-sm:hidden"/>
              {title}
            </small>
            <strong className="text-[31px] leading-tight font-bold tracking-tight tabular-nums">{n}</strong>
          </AdminButton>
        ))}
      </div>
      <div className="grid min-w-0 gap-4 min-[921px]:grid-cols-[minmax(0,1.75fr)_minmax(220px,1fr)]">
        <article className={ui.section}>
          <div className={ui.row}>
            <h2 className="text-[17px] font-bold tracking-tight">{t('近七日', 'Last 7 days')}</h2>
            <div className="flex items-center gap-3 [&_small]:inline-flex [&_small]:items-center [&_small]:gap-1.5 [&_small]:before:size-2 [&_small]:before:rounded-sm [&_small]:before:bg-mark [&_small+small]:before:bg-[#67968c]">
              <small className={ui.note}>{t('注册', 'Signups')}</small>
              {enabled('billing') && <small className={ui.note}>{t('订单', 'Orders')}</small>}
            </div>
          </div>
          <div role="list" aria-label={enabled('billing') ? t('每日注册和订单', 'Daily signups and orders') : t('每日注册', 'Daily signups')} className="mt-5 flex min-w-0 items-end justify-around gap-1.5">
            {days.map((day) => (
              <div role="listitem" key={day.date} className="min-w-0 flex-1 text-center">
                <div className="mb-2 flex h-28 items-end justify-center gap-1 border-b border-border">
                  <i className="relative w-[32%] max-w-4 rounded-t-sm bg-mark" style={{ height: (day.accounts / scale) * 100 + '%' }}>
                    <span className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 text-[11px] text-muted-foreground not-italic">{day.accounts}</span>
                  </i>
                  {enabled('billing') && (
                    <i className="relative w-[32%] max-w-4 rounded-t-sm bg-[#67968c]" style={{ height: (day.orders / scale) * 100 + '%' }}>
                      <span className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 text-[11px] text-muted-foreground not-italic">{day.orders}</span>
                    </i>
                  )}
                </div>
                <small className="text-[11px] text-muted-foreground">{day.date}</small>
              </div>
            ))}
          </div>
        </article>
        <article className={ui.panel}>
          <h2 className="text-[17px] font-bold tracking-tight">{t('待处理', 'Needs attention')}</h2>
          <div className="mt-3 grid divide-y divide-border">
            {queue.map(([label, count, id, status]) => (
              <AdminButton variant="ghost" className="justify-start rounded-none px-0 py-2 font-normal text-foreground" key={id} onClick={() => choose(id, status)}>
                {label}
                <b className={count ? 'ml-auto text-accent-foreground' : 'ml-auto'}>{count}</b>
                <ArrowRight />
              </AdminButton>
            ))}
          </div>
        </article>
      </div>
      {uiModules.map(({ feature, Overview }) => Overview && (
        <Suspense key={feature} fallback={<Busy />}><Overview /></Suspense>
      ))}
      <article className={ui.section}>
        <h2 className="text-[17px] font-bold tracking-tight">{t('最近动态', 'Activity')}</h2>
        <AdminList<Timeline>
          operation="admin.activity"
          placeholder={t('搜索动态', 'Search activity')}
          pageSize={6}
          render={(events) => <History events={events} inspect={inspect} />}
        />
      </article>
      {person && <UserDetails id={person} close={() => inspect('')} />}
    </>
  )
}

function ServiceInventory() {
  const { state, run, notify, t, busy } = useUi('service.test')
  const inventory = useRemote<{ id: string; name: string; configured: boolean; testable: boolean }[]>('admin/services', undefined, state)
  if (inventory.error) return <Retry {...inventory} />
  if (!inventory.value) return <Busy />
  return (
    <AdminList
      rows={inventory.value}
      search={(s) => s.name}
      placeholder={t('搜索服务', 'Find a service')}
      render={(page) => (
        <div className={ui.list}>
          {page.map((s) => (
            <div key={s.id} className={ui.row}>
              <b>{s.name}</b>
              <span>{s.id === 'email'
                ? s.configured
                  ? t('已配置，未验证送达', 'Configured; delivery not verified')
                  : t('账户邮件不可用或仅本地预览', 'Account email unavailable or local preview only')
                : s.configured ? t('已配置', 'Configured') : t('未配置', 'Not configured')}</span>
              {s.testable && (
                <AdminButton disabled={busy || !s.configured} onClick={() => run('service.test', {id:s.id},result=>notify(result.evidence==='configuration' ? t('本地配置校验通过，未联系外部服务。','Configuration checked locally. No provider contacted.') : t('只读服务接口响应成功，未执行写入。','Read-only check succeeded. Nothing was changed.')))}>
                  {t('检查服务', 'Check service')}
                </AdminButton>
              )}
            </div>
          ))}
        </div>
      )}
    />
  )
}

function Operations({ section, initial }: { section: string; initial?: string }) {
  const { t, run, busy } = useUi('delivery.retry')
  switch (section) {
    case 'audit':
      return (
        <AdminList<Audit>
          operation="audit.list"
          placeholder={t('按操作、账户或令牌筛选', 'Filter by operation, user or agent')}
          render={(page) => (
            <div className={ui.list}>
              {page.map((a) => (
                <div className={ui.row} key={a.id}>
                  <div>
                    {a.operation}
                    <small className={ui.note}>
                      {a.email ?? a.userId} · {a.agentId || 'Web'} · {a.status || '—'} {a.targetId} {a.durationMs != null && `· ${a.durationMs} ms`}
                    </small>
                  </div>
                  <small className={ui.note}>{stamp(a.createdAt)}</small>
                </div>
              ))}
            </div>
          )}
        />
      )
    case 'services':
      return <ServiceInventory />
    case 'deliveries':
      return (
        <AdminList<Delivery>
          operation="delivery.list"
          initial={initial}
          labels={['failed', 'pending', 'sent']}
          placeholder={t('搜索渠道、操作或编号', 'Search channel, operation or ID')}
          render={(page) => (
            <div className={ui.list}>
              {page.map((item) => (
                <div key={item.id} className={ui.row}>
                  <div>
                    <b>
                      {item.channel} · {item.operation}
                    </b>{' '}
                    <Status value={item.status} />
                    <small className={ui.note}>
                      {stamp(item.createdAt)} · {t('尝试次数', 'Attempts')} {item.attempts}
                    </small>
                    {item.lastError && <p className="leading-relaxed text-muted-foreground">{item.lastError}</p>}
                    {item.status !== 'sent' && item.nextAt > 0 && (
                      <small className={ui.note}>
                        {t('自动重试', 'Retry scheduled')} · {stamp(item.nextAt)}
                      </small>
                    )}
                  </div>
                  {item.status === 'failed' && (
                    <AdminButton disabled={busy} onClick={() => run('delivery.retry', { id: item.id })}>
                      {t('重新投递', 'Retry delivery')}
                    </AdminButton>
                  )}
                </div>
              ))}
            </div>
          )}
        />
      )
    default:
      return null
  }
}

export function Admin() {
  const {
    t,
    refresh,
    notify,
    path,
    state,
  } = useUi()
  const navigate = useNavigate()
  const {sandbox,admin} = state
  const initial = useLocation({ select: location => new URLSearchParams(location.searchStr).get('status') ?? undefined })
  const ready = useHydrated()
  const [menu, show] = useState(false),
    [loading, spin] = useState(false)
  const {groups,target} = adminNavigation(state, path, t)
  if (!target) return <MissingPage />
  const [id, title] = target
  function choose(section: string, status?: string) {
    show(false)
    void navigate({ to: adminPath(section), search: status ? { status } : {} })
  }
  const nav = (
    <nav aria-label={t('管理导航','Admin navigation')} className="grid gap-5">
      {groups.map(
        ([name, items]) =>
          (
            <section key={name} className="grid gap-1">
              <small className="px-3 pb-1 text-xs font-semibold text-muted-foreground">{name}</small>
              {items.map(([key, label, Icon]) => (
                <Link key={key} to={adminPath(key)} preload={false} aria-current={key === id ? 'page' : undefined} onClick={() => show(false)}
                  className="flex min-h-10 items-center gap-3 rounded-control px-3 py-2 font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent-foreground">
                  <Icon aria-hidden className="size-4 shrink-0" />
                  {label}
                </Link>
              ))}
            </section>
          ),
      )}
    </nav>
  )
  let body: ReactNode
  switch (id) {
    case 'overview':
      body = admin ? <Overview choose={choose} /> : <HealthBanner />
      break
    case 'users':
      body = admin ? <People /> : <TeamUsers />
      break
    case 'timeline':
      body = <TeamHistory />
      break
    case 'presentation':
      body = <PresentationSettings />
      break
    case 'invitations':
      body = <Invitations />
      break
    case 'settings':
      body = <SiteSettings />
      break
    case 'roles':
      body = <Roles />
      break
    default: {
      const Panel = uiModules.find(module => module.menu?.some(([, section]) => section === id))?.Panel
      body = Panel ? (
        <Suspense fallback={<Busy />}>
          <ClientControls><Panel section={id} initial={initial} /></ClientControls>
        </Suspense>
      )
        : admin ? <Operations section={id} initial={initial} /> : null
    }
  }
  return (
    <div className="grid min-h-[calc(100dvh-var(--head))] min-w-0 grid-cols-[218px_minmax(0,1fr)] max-[1060px]:grid-cols-[182px_minmax(0,1fr)] max-[870px]:grid-cols-[minmax(0,1fr)]">
      <aside className="border-r border-border bg-card max-[870px]:hidden"><div className="sticky top-0 max-h-dvh overflow-auto px-4 py-6">{nav}</div></aside>
      <main className="mx-auto w-full max-w-[1320px] min-w-0 px-[clamp(24px,4vw,60px)] pt-8 pb-16 max-[680px]:px-3 max-[680px]:pt-5">
        <div className="mb-6 flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className={ui.group}>
            <AdminButton variant="outline" size="icon" className="min-[871px]:hidden" disabled={!ready} aria-haspopup="dialog" aria-expanded={menu} aria-label={t('打开管理导航', 'Open admin menu')} onClick={() => show(true)}>
              <PanelLeft />
            </AdminButton>
            <div>
              <small className={ui.note}>
                {t('管理后台', 'Admin')}
                {sandbox && ' · ' + t('沙盒', 'Sandbox')}
              </small>
              <h1 className="text-[27px] leading-tight font-bold tracking-tight">{title}</h1>
            </div>
          </div>
          <AdminButton
            disabled={!ready || loading}
            aria-busy={loading}
            onClick={async () => {
              spin(true)
              try { await refresh() }
              catch { notify(t('刷新失败，请重试。', 'Could not refresh. Try again.')) }
              finally { spin(false) }
            }}
          >
            <RefreshCw className={loading ? 'animate-spin motion-reduce:animate-none' : ''} />
            {t('刷新', 'Refresh')}
          </AdminButton>
        </div>
        <div className={ui.stack} key={id + (initial ?? '')}>
          <ClientControls>{body}</ClientControls>
        </div>
      </main>
      {menu && (
        <AdminDialog title={t('管理后台', 'Admin')} close={() => show(false)}>
          {nav}
        </AdminDialog>
      )}
    </div>
  )
}

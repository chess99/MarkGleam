import { useConfirmation } from '../components/ui/confirmation'
import { Textarea } from '../components/ui/input'
import { adminStyle as ui, AdminButton, AdminDialog } from '../components/blocks/admin-controls'
import { useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import {
  ArrowUpRight,
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Boxes,
  CircleDollarSign,
  ClipboardList,
  Gift,
  Headphones,
  History as HistoryIcon,
  KeyRound,
  LayoutDashboard,
  Mail,
  PanelLeft,
  Receipt,
  RefreshCw,
  Settings2,
  ShieldCheck,
  TicketCheck,
  Users,
  Wallet,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { enabled, product, type Feature } from '../product'
import { Tickets } from './Support' // @only support
import { PresentationSettings } from './PresentationSettings'
import { SiteSettings } from './SiteSettings'
import { Invitations } from './Invitations'
import { Roles, TeamUsers, TeamHistory, canVisit } from './Roles'
import { TeamTickets } from './Roles' // @only support
import { AdminList } from './AdminList'
import { BusinessInsights } from './BusinessInsights' // @only billing
import { PeriodReport } from './PeriodReport' // @only billing
import { PartnerReview, MarkPayout, PayoutExport, CommissionLines } from './PartnerOps' // @only affiliate
import { Catalog, Codes } from './AdminCommerce' // @only billing
import { Commission } from './AdminCommerce' // @only affiliate
import { History, People, UserDetails } from './AdminPeople'
import { useLocalOrder } from './AdminPeople' // @only showcase
import { PaymentRefund } from './StripeRefund' // @only showcase
import { Records } from './AdminPeople' // @only billing
import { Posts } from './Journal' // @only content
import { Busy, Retry, Status, money, stamp, useRemote, useUi } from './common'
import type { Agent, Approval, Audit, Delivery, Submission, Ticket, Timeline, Withdrawal } from './common'
import { ListingCover } from '../components/blocks/listing-cover' // @only showcase

type MenuItem = [string, string, LucideIcon, Feature?]
type Choose = (id: string, status?: string) => void

function HealthBanner({onAttention}:{onAttention?:()=>void}) {
  const { t,state }=useUi()
  const health=useRemote<{status:'attention'|'ok'; checkedAt:number}>('actions/site.health',{},state)
  if(health.error) return <p role="status">{t('暂时无法读取站点健康状态。','Site health is currently unavailable.')}</p>
  if(!health.value) return null
  return <div role="status" className={'flex flex-wrap items-center justify-between gap-2 rounded-card border px-4 py-3 '+
    (health.value.status==='ok' ? 'border-border bg-card' : 'border-mark bg-muted')}>
    <strong>{health.value.status==='ok' ? t('站点运行正常','Site healthy') : t('有后台队列需要检查','A background queue needs attention')}</strong>
    {onAttention && health.value.status==='attention' && <AdminButton variant="ghost" onClick={onAttention}>{t('查看服务','Open services')}</AdminButton>}
    <span className="text-sm text-muted-foreground">{stamp(health.value.checkedAt)}</span>
  </div>
}

function Overview({ choose }: { choose: Choose }) {
  const {
    t,
    state: { data },
  } = useUi()
  const [person, inspect] = useState('')

  const { overview, funnel } = data.admin!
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
      <HealthBanner onAttention={()=>choose('services')} />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,155px),1fr))] gap-3 max-[680px]:grid-cols-2">
        {metrics.map(([title, n, Icon, id]) => (
          <AdminButton className="min-w-0 flex-col items-start gap-2 rounded-card px-5 py-4 text-left whitespace-normal hover:border-mark" onClick={() => choose(id)} key={id}>
            <small className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon className="text-accent-foreground"/>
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
          <div role="list" aria-label={t("每日注册和订单", "Daily signups and orders")} className="mt-5 flex min-w-0 items-end justify-around gap-1.5">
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
      {/* @module billing */}
      {enabled('billing') && <PeriodReport />}
      {/* @end */}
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

// @module showcase
function SubmissionOrder({ orderId, userId, contentStatus, refundMode, close }: {
  orderId: string; userId: string; contentStatus: Submission['status']; refundMode:boolean; close: () => void
}) {
  const { t,run,state } = useUi()
  const { result, refresh } = useLocalOrder(orderId, userId)
  const record = typeof result === 'object' && result.order.planId === 'submission' ? result : undefined
  return (
    <AdminDialog title={refundMode ? t('拒绝投稿并退款','Decline and refund submission') : t('投稿订单', 'Submission order')} close={close}>
      <p className="leading-relaxed text-muted-foreground">{t('内容状态（审核列表）', 'Content status (review list)')}: <Status value={contentStatus} /></p>
      <p className="leading-relaxed text-muted-foreground">{t('这里只读取本站订单。本站状态不能确认支付渠道是否已完成退款。',
        'This only reads the site’s order record. Local status cannot confirm that the payment provider completed a refund.')}</p>
      <div className={ui.row}>
        <span role="status">
          {t('本地订单状态', 'Local order status')}: {record
            ? <Status value={record.order.status} />
            : result === 'error' ? t('读取失败，请重试', 'Could not read the order. Try again.')
              : result ? t('未知（无法查看此订单）', 'Unknown (order unavailable)')
                : t('正在读取…', 'Reading…')}
        </span>
        <AdminButton disabled={!result} onClick={refresh}>{t('刷新本地记录', 'Refresh local record')}</AdminButton>
      </div>
      {record && <small className={ui.note}>{t('本地记录读取时间', 'Local record checked')}: {stamp(record.at)}</small>}
      {refundMode && state.admin && record && <section className={ui.stack}>
        <p>{t('只有确认全额退款后才拒绝投稿并撤销相关权益。等待渠道结果时不重复提交。',
          'The submission is declined only after a confirmed full refund. Do not resubmit while the provider outcome is unknown.')}</p>
        {state.sandbox && record.order.status==='paid' ?
          <AdminButton variant="destructive" onClick={()=>run('billing.refund',{orderId},refresh)}>{t('确认沙盒退款','Confirm sandbox refund')}</AdminButton> :
          !state.sandbox && record.order.paymentProvider && ['stripe','creem','paypal','alipay','wechat'].includes(record.order.paymentProvider) &&
            ['paid','refunded'].includes(record.order.status) ?
            <PaymentRefund order={record.order} refresh={()=>{refresh()}}/> : null}
      </section>}
    </AdminDialog>
  )
}

function SubmissionReviewRow({ submission: s }: { submission: Submission }) {
  const ask = useConfirmation()
  const { t, run, busy, state: { admin, permissions = [] } } = useUi()
  const [decision, decide] = useState<'correct' | 'hide'>()
  const [note, writeNote] = useState('')
  const revision = s.reviewVersion ?? 0
  const [open, setOpen] = useState(false)
  const [refundMode, setRefundMode] = useState(false)
  const canReadOrder = Boolean(s.orderId && s.userId && (admin || permissions.includes('billing.orders')))
  return (
    <div className={ui.row}>
      <div>
        <a className="text-accent-foreground hover:underline" href={s.url} target="_blank" rel="noreferrer">
          {s.title} <ArrowUpRight />
        </a>{' '}
        <span>{t('内容状态', 'Content status')}: <Status value={s.status} /></span>
        <p className="leading-relaxed text-muted-foreground">{s.body}</p>
        <small className={ui.note}>{s.email ?? s.userId}</small>
        <div>
          {canReadOrder
            ? <AdminButton variant="ghost" className="h-auto min-h-0 px-1 py-0 text-accent-foreground" onClick={() => {setRefundMode(false);setOpen(true)}}>
                {t('查看本地订单状态', 'Check local order status')}
              </AdminButton>
            : <small className={ui.note}>{t('本地订单状态：未知', 'Local order status: Unknown')}</small>}
        </div>
        {s.reviewNote && <p className="leading-relaxed text-muted-foreground">{t('编辑意见', 'Editor feedback')}: {s.reviewNote}</p>}
        {s.cover && s.cover !== 'none' && <ListingCover cover={s.cover} label={t('投稿封面', 'Listing cover')} />}
      </div>
      <div className={ui.group}>
        {s.status === 'pending' && <>
          <AdminButton variant="secondary" disabled={busy} onClick={async () => (await ask(t('通过后会公开项目。继续吗？', 'Publish this listing?'))) &&
            run('submission.review', { id: s.id, approve: true, revision })}>{t('通过', 'Approve')}</AdminButton>
          <AdminButton onClick={() => { writeNote(''); decide('correct') }}>{t('退回修改', 'Request changes')}</AdminButton>
        </>}
        {admin && canReadOrder && ['pending','correction','approved'].includes(s.status) &&
          <AdminButton variant="destructive" onClick={()=>{setRefundMode(true);setOpen(true)}}>{t('拒绝并退款','Decline and refund')}</AdminButton>}
        {s.status === 'approved' && <AdminButton onClick={() => { writeNote(''); decide('hide') }}>{t('下架', 'Unpublish')}</AdminButton>}
      </div>
      {decision && <AdminDialog title={decision === 'hide' ? t('下架投稿', 'Unpublish listing') : t('退回修改', 'Request changes')} close={() => decide(undefined)}>
        <form className={ui.stack} onSubmit={e => {
          e.preventDefault()
          run(decision === 'hide' ? 'submission.unpublish' : 'submission.review', {
            id: s.id, revision, reason: note, ...(decision === 'correct' && { approve: false }),
          }, () => decide(undefined))
        }}>
          <label className={ui.label}>{t('给作者的说明', 'Feedback for the author')}
            <Textarea value={note} onChange={e => writeNote(e.target.value)} required maxLength={500} />
          </label>
          <p className="leading-relaxed text-muted-foreground">{t('此操作不会退款。作者可按意见修改，沿用原订单再次送审。', 'This does not issue a refund. The author can revise and resubmit using the same order.')}</p>
          <AdminButton type="submit" variant="secondary" disabled={busy || !note.trim()}>{t('确认并通知作者', 'Confirm and notify author')}</AdminButton>
        </form>
      </AdminDialog>}
      {open && canReadOrder && <SubmissionOrder key={s.orderId + ':' + s.userId}
        orderId={s.orderId} userId={s.userId} contentStatus={s.status} refundMode={refundMode} close={() => setOpen(false)} />}
    </div>
  )
}
// @end

function ServiceInventory() {
  const { state, run, notify, t } = useUi()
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
                <AdminButton disabled={!s.configured} onClick={() => run('service.test', {id:s.id},result=>notify(result.evidence==='configuration' ? t('本地配置校验通过，未联系外部服务。','Configuration checked locally. No provider contacted.') : t('只读服务接口响应成功，未执行写入。','Read-only check succeeded. Nothing was changed.')))}>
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
  const ask = useConfirmation()
  const {
    run,
    t,
  } = useUi()
  function decisions(name: string, id: string) {
    return (
      <div className={ui.group}>
        <AdminButton
          variant="secondary"
          onClick={async () =>
            (await ask(t('确认通过并执行？', 'Approve and execute?'))) && run(name, { id, approve: true })
          }
        >
          {
            name === 'affiliate.decide' ? t('确认已打款', 'Mark paid') : // @only affiliate
            t('通过', 'Approve')
          }
        </AdminButton>
        <AdminButton onClick={async () => (await ask(t('确认拒绝？', 'Reject request?'))) && run(name, { id, approve: false })}>
            {t('拒绝', 'Reject')}
          </AdminButton>
      </div>
    )
  }
  switch (section) {
    // @module support
    case 'tickets':
      return (
        <AdminList<Ticket>
          operation="ticket.list"
          initial={initial}
          placeholder={t('搜索工单号、邮箱、主题或消息', 'Search ticket ID, email, subject or message')}
          labels={['open', 'replied', 'closed']}
          render={(page) => (
            <div className="grid min-w-0 divide-y divide-border">
              <Tickets tickets={page} admin />
            </div>
          )}
        />
      )
    // @end
    // @module content
    case 'posts':
      return <Posts />
    // @end
    // @module showcase
    case 'submissions':
      return (
        <AdminList<Submission>
          operation="submission.list"
          initial={initial}
          placeholder={t('搜索投稿名称、网址或邮箱', 'Search projects, URLs or emails')}
          labels={['unpaid', 'pending', 'correction', 'approved', 'withdrawn', 'rejected']}
          render={(page) => (
            <div className={ui.list}>
              {page.map((s) => (
                <SubmissionReviewRow key={s.id} submission={s} />
              ))}
            </div>
          )}
        />
      )
    // @end
    // @module affiliate
    case 'affiliate':
      return (
        <>
          <PartnerReview />
          <Commission />
          <CommissionLines />
          <PayoutExport />
          <h2 className="text-[17px] font-bold tracking-tight">{t('提现申请', 'Payout requests')}</h2>
          <AdminList<Withdrawal>
            operation="affiliate.withdrawals"
            initial={initial}
            labels={['pending', 'paid', 'rejected']}
            placeholder={t('搜索收款账户或邮箱', 'Search payout account or email')}
            render={(page) => (
              <div className={ui.list}>
                {page.map((w) => (
                  <div className={ui.row} key={w.id}>
                    <div>
                      {money(w.amount)} · {w.account} <Status value={w.status} />
                      <small className={ui.note}>
                        {w.email ?? w.userId} · {stamp(w.createdAt)}
                      </small>
                    </div>
                    {w.status === 'pending' ? <MarkPayout payout={w} /> : w.transferReference && <code>{w.transferReference}</code>}
                  </div>
                ))}
              </div>
            )}
          />
        </>
      )
    // @end
    // @module agents
    case 'approvals':
      return (
        <AdminList<Approval>
          operation="approval.list"
          initial={initial}
          labels={['pending', 'approved', 'rejected']}
          placeholder={t('搜索操作、令牌或申请编号', 'Search operation, key or ID')}
          render={(page) => (
            <div className={ui.list}>
              {page.map((a) => (
                <div className={ui.row} key={a.id}>
                  <div>
                    <b>{a.operation}</b> <Status value={a.status} />
                    <small className={ui.note}>
                      {a.agentName ?? a.agentId} · {stamp(a.createdAt)}
                    </small>
                    <code>{JSON.stringify(a.input)}</code>
                    {a.quote && (
                      <p className="leading-relaxed text-muted-foreground">
                        {t('报价', 'Quote')} · {JSON.stringify(a.quote)}
                      </p>
                    )}
                  </div>
                  {a.status === 'pending' && decisions('approval.decide', a.id)}
                </div>
              ))}
            </div>
          )}
        />
      )
    case 'agents':
      return (
        <AdminList<Agent>
          operation="agent.list"
          labels={['active', 'expired', 'revoked']}
          placeholder={t('搜索令牌名称、编号或邮箱', 'Search keys, IDs or email')}
          render={(page) => (
            <div className={ui.list}>
              {page.map((a) => (
                <div className={ui.row} key={a.id}>
                  <div>
                    <b>{a.name}</b> · {a.email ?? a.userId}
                    <small className={ui.note}>{a.scopes.join(' · ')}</small>
                  </div>
                  {a.revokedAt || a.expiresAt <= Date.now() ? (
                    <small className={ui.note}>{a.revokedAt ? t('已撤销', 'Revoked') : t('已过期', 'Expired')}</small>
                  ) : (
                    <AdminButton
                      onClick={async () =>
                        (await ask(t('确定撤销令牌？', 'Revoke key?'))) && run('agent.revoke', { id: a.id })
                      }
                    >
                      {t('撤销', 'Revoke')}
                    </AdminButton>
                  )}
                </div>
              ))}
            </div>
          )}
        />
      )
    // @end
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
                    <AdminButton onClick={() => run('delivery.retry', { id: item.id })}>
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
    state: { sandbox, admin, permissions = [] },
  } = useUi()
  const navigate = useNavigate()
  const selected = useLocation({ select: (location) => new URLSearchParams(location.searchStr).get('section') })
  const [initial, setInitial] = useState<string>()
  const [menu, show] = useState(false),
    [loading, spin] = useState(false)
  const groups: [string, MenuItem[]][] = [
    [
      t('工作区', 'Workspace'),
      [
        ['overview', t('概览', 'Overview'), LayoutDashboard],
        ['users', t('用户', 'Users'), Users],
        ['timeline', t('用户时间线', 'Timeline'), HistoryIcon],
        ['tasks', t('生成任务', 'Tasks'), Workflow, 'ai'], // @only ai
        ['tickets', t('工单', 'Support'), Headphones, 'support'], // @only support
      ],
    ],
    [
      t('商品与交易', 'Commerce'),
      [
        ['catalog', t('商品', 'Catalog'), Boxes, 'billing'], // @only billing
        ['orders', t('订单', 'Orders'), ClipboardList, 'billing'], // @only billing
        ['payments', t('支付记录', 'Payments'), Receipt, 'billing'], // @only billing
        ['refunds', t('退款记录', 'Refunds'), CircleDollarSign, 'billing'], // @only billing
        ['subscriptions', t('订阅台账', 'Subscriptions'), ClipboardList, 'billing'], // @only billing
        ['credits', t('积分流水', 'Credit ledger'), Wallet, 'billing'], // @only billing
        ['cohorts', t('注册同期群', 'Signup cohorts'), LayoutDashboard, 'billing'], // @only billing
        ['period', t('期间对比', 'Period report'), Receipt, 'billing'], // @only billing
        ['codes', t('兑换码', 'Codes'), Gift, 'billing'], // @only billing
        ['affiliate', t('佣金与提现', 'Referrals'), Wallet, 'affiliate'], // @only affiliate
      ],
    ],
    [
      t('内容', 'Content'),
      [
        ['posts', t('博客', 'Posts'), BookOpen, 'content'], // @only content
        ['submissions', t('投稿', 'Submissions'), TicketCheck, 'showcase'], // @only showcase
      ],
    ],
    [
      t('系统', 'System'),
      [
        ['roles', t('权限组', 'Roles'), ShieldCheck],
        ['approvals', t('审批', 'Approvals'), BadgeCheck, 'agents'], // @only agents
        ['agents', t('令牌', 'Agents'), KeyRound, 'agents'], // @only agents
        ['audit', t('审计', 'Audit'), HistoryIcon],
        ['services', t('服务', 'Services'), Settings2],
        ['presentation', t('站点设置', 'Site settings'), Settings2],
        ['settings', t('服务配置', 'Configuration'), KeyRound],
        ['invitations', t('注册邀请', 'Registration invitations'), KeyRound],
        ['deliveries', t('通知投递', 'Deliveries'), Mail],
      ],
    ],
  ]
  const allowed = ([key, , , feature]: MenuItem) =>
    !(product.lifetime && ['credits','subscriptions'].includes(key)) &&
    (key !== 'presentation' || Boolean(admin?.listPageSize)) &&
    (key !== 'settings' || Boolean(admin?.settings && !sandbox)) &&
    (key !== 'invitations' || Boolean(admin?.auth?.invitations)) &&
    (!feature || enabled(feature)) &&
    (admin ? key !== 'timeline' : canVisit(key, permissions))
  const choices = groups.flatMap(([, items]) => items).filter(allowed)
  if (!choices.length) return null
  const [id, title] = choices.find((item) => item[0] === selected) ?? choices[0]
  function choose(section: string, status?: string) {
    setInitial(status)
    show(false)
    void navigate({ to: '/admin', search: { section } })
    window.scrollTo(0, 0)
  }
  const nav = (
    <nav aria-label={t('管理导航','Admin navigation')} className="grid gap-5">
      {groups.map(
        ([name, items]) =>
          items.some(allowed) && (
            <section key={name} className="grid gap-1">
              <small className="px-3 pb-1 text-xs font-semibold text-muted-foreground">{name}</small>
              {items.filter(allowed).map(([key, label, Icon]) => (
                <AdminButton variant="ghost" className="w-full justify-start gap-3 px-3 py-2 text-left text-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground" key={key} aria-pressed={key === id} onClick={() => choose(key)}>
                  <Icon />
                  {label}
                </AdminButton>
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
    // @module content
    case 'posts':
      body = <Posts />
      break
    // @end
    // @module support
    case 'tickets':
      body = admin ? <Operations section={id} initial={initial} /> : <TeamTickets />
      break
    // @end
    // @module ai
    case 'tasks':
      body = <Records operation="ai.tasks" />
      break
    // @end
    // @module billing
    case 'orders':
    case 'payments':
    case 'refunds':
      body = <Records operation={('billing.' + id) as 'billing.orders' | 'billing.refunds' | 'billing.payments'} />
      break
    case 'subscriptions':
    case 'credits':
    case 'cohorts':
      body = <BusinessInsights key={id} section={id} />
      break
    case 'period':
      body = <PeriodReport />
      break
    case 'codes':
      body = <Codes />
      break
    case 'catalog':
      body = <Catalog />
      break
    // @end
    default:
      body = admin ? <Operations section={id} initial={initial} /> : null
  }
  return (
    <div className="grid min-h-[calc(100dvh-var(--head))] min-w-0 grid-cols-[218px_minmax(0,1fr)] max-[1060px]:grid-cols-[182px_minmax(0,1fr)] max-[870px]:grid-cols-[minmax(0,1fr)]">
      <aside className="border-r border-border bg-card max-[870px]:hidden"><div className="sticky top-0 max-h-dvh overflow-auto px-4 py-6">{nav}</div></aside>
      <main className="mx-auto w-full max-w-[1320px] min-w-0 px-[clamp(24px,4vw,60px)] pt-8 pb-16 max-[680px]:px-3 max-[680px]:pt-5">
        <div className="mb-6 flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className={ui.group}>
            <AdminButton variant="outline" size="icon" className="min-[871px]:hidden" title={t('打开管理导航', 'Open admin menu')} onClick={() => show(true)}>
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
            disabled={loading}
            onClick={async () => {
              spin(true)
              await refresh()
              spin(false)
            }}
          >
            <RefreshCw className={loading ? 'animate-spin motion-reduce:animate-none' : ''} />
            {t('刷新', 'Refresh')}
          </AdminButton>
        </div>
        <div className={ui.stack} key={id + (initial ?? '')}>
          {body}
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

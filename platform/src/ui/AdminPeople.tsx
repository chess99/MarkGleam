import { siteFetch } from './common'
import { useConfirmation } from '../components/ui/confirmation'
import { OperatorPassword } from './OperatorPassword'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../components/ui/tabs'
import { Input } from '../components/ui/input'
import { adminStyle as ui, AdminButton, AdminDialog } from '../components/blocks/admin-controls'
import { useEffect, useState } from 'react'
import { Gift, Coins } from 'lucide-react'
import { AdminList, Table } from './AdminList'
import { Rights } from './Rights' // @only billing
import { PaymentRefund } from './StripeRefund' // @only billing
import { MemberFields } from './AdminCommerce' // @only billing
import { enabled, product } from '../product'
import {
  Busy,
  Copy,
  Send,
  Status,
  date,
  stamp,
  money,
  useUi,
  values,
  type User,
  type Order,
  type Entry,
  type State,
} from './common'

type Event = State['data']['timeline'][number]
type Person = User & { maskedEmail: string }
function AccessLevel({level}:{level: User['accessLevel']}) {
  const {t} = useUi()
  if (!level) return null
  return <span className="text-sm font-medium">{level==='lifetime' ? t('永久会员','Lifetime')
    : level==='member' ? t('限时会员','Member') : level==='trial' ? t('试用中','Trial')
    : level==='disabled' ? t('停用','Disabled') : t('免费版','Free')}</span>
}
// @module billing
type Job = Entry & { kind: string; cost: number; provider?: string; finishedAt?: number }
type Activity = 'ai.tasks' | 'billing.orders' | 'billing.payments' | 'billing.refunds'
// @end

export function History({ events, inspect }: { events: Event[]; inspect?: (id: string) => void }) {
  const { t, en, state } = useUi()
  const admin = Boolean(state.admin)
  const path = en ? '/admin' : '/zh/admin'
  return (
    <div className="grid gap-4 p-4">
      {events.map((item) => (
        <div key={item.id} className="group flex gap-3"><i aria-hidden="true" className={'mt-1.5 size-2 shrink-0 rounded-full '+(
          /failed|refunded|rejected|revoked/.test(item.context?.kind??'') ? 'bg-red-500' :
            /paid|succeeded|approved|granted/.test(item.context?.kind??'') ? 'bg-emerald-500' : 'bg-mark')}/>
          <div>
            {item.context && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <code className="rounded bg-muted px-1.5 py-0.5">{item.context.kind}</code>
              {item.context.resourceId && <code>{item.context.resourceId}</code>}
              {/* @module billing */}
              {admin && item.context.kind.startsWith('order.') && item.context.resourceId &&
                <a className="underline" href={path+'?section=orders&billing.orders.q='+encodeURIComponent(item.context.resourceId)}>{t('查看订单','View order')}</a>}
              {admin && item.context.kind.startsWith('credits.') && item.userId &&
                <a className="underline" href={path+'?section=credits&billing.creditLedger.q='+encodeURIComponent(item.userId)}>{t('查看积分','View credits')}</a>}
              {/* @end */}
              {/* @module support */}
              {admin && item.context.kind.startsWith('ticket.') && item.context.resourceId &&
                <a className="underline" href={path+'?section=tickets&ticket.list.q='+encodeURIComponent(item.context.resourceId)}>{t('查看工单','View ticket')}</a>}
              {/* @end */}
            </div>}
            {item.body}
            <small className={ui.note}>
              {inspect && (
                <>
                  <AdminButton variant="ghost" className="h-auto min-h-0 px-1 py-0 text-accent-foreground" onClick={() => inspect(item.userId)}>
                    {item.userName ?? item.userId}
                  </AdminButton>{' '}
                  ·{' '}
                </>
              )}
              {stamp(item.createdAt)}
            </small>
          </div>
        </div>
      ))}
    </div>
  )
}
// @module billing
export function Records({ operation, userId }: { operation: Activity; userId?: string }) {
  const {
    t,
    state: { admin },
  } = useUi()
  const transactions = operation !== 'ai.tasks'
  const labels = transactions
    ? operation === 'billing.orders'
      ? ['pending', 'paid', 'refunded']
      : operation === 'billing.payments'
        ? ['paid', 'refunded']
        : undefined
    : ['pending', 'succeeded', 'failed']
  const [detail, open] = useState<{ scope: string; row: Order | Job }>()
  const [selected, select] = useState<User>()
  const [choosing, choose] = useState(false)
  const person = userId ?? selected?.id ?? ''
  const scope = operation + ':' + person
  return (
    <>
      {admin && !userId && (
        <div className={ui.group}>
          <AdminButton aria-label={t('筛选用户', 'Filter by user')} onClick={() => choose(true)}>
            {selected ? selected.name + ' · ' + selected.email : t('所有用户', 'All users')}
          </AdminButton>
          {selected && <AdminButton onClick={() => select(undefined)}>{t('清除筛选', 'Clear filter')}</AdminButton>}
          {choosing && (
            <AdminDialog title={t('筛选用户', 'Filter by user')} close={() => choose(false)}>
              <AdminList<User>
                operation="admin.accounts"
                pageSize={6}
                placeholder={t('查找昵称、邮箱或编号', 'Search name, email or ID')}
                render={(items) => (
                  <div className={ui.list}>
                    {items.map((u) => (
                      <div key={u.id} className={ui.row}>
                        <div>
                          <b>{u.name}</b>
                          <small className={ui.note}>{u.email}</small>
                        </div>
                        <AdminButton
                          aria-label={t('选择', 'Select') + ' ' + u.name}
                          onClick={() => {
                            select(u)
                            choose(false)
                          }}
                        >
                          {t('选择', 'Select')}
                        </AdminButton>
                      </div>
                    ))}
                  </div>
                )}
              />
            </AdminDialog>
          )}
        </div>
      )}
      <AdminList<Order | Job>
        key={person + operation}
        operation={operation}
        userId={person || undefined}
        labels={labels}
        placeholder={
          transactions
            ? t('搜索订单号、商品编号或支付渠道', 'Search order ID, plan ID or provider')
            : t('搜索任务编号、类型或模型', 'Search ID, task type or provider')
        }
        render={(page) => (
          <Table
            columns={[
              transactions ? t('订单', 'Order') : t('生成任务', 'Task'),
              t('用户', 'User'),
              transactions ? t('金额', 'Amount') : t('积分', 'Credits'),
              t('状态', 'Status'),
              t('时间', 'Time'),
            ]}
            rows={page.map((row) => {
              const order = 'planId' in row
              const at = order
                ? operation === 'billing.refunds'
                  ? row.refundedAt
                  : operation === 'billing.payments'
                    ? row.paidAt
                    : undefined
                : row.finishedAt
              return [
                <div>
                  <AdminButton variant="ghost" className="h-auto min-h-0 px-1 py-0 text-accent-foreground" onClick={() => open({ scope, row })}>
                    {order ? row.planId : row.kind}
                  </AdminButton>
                  <small className={ui.note}>
                    {row.id.slice(0, 8)} · {order ? row.paymentProvider || '—' : row.provider || '—'}
                  </small>
                </div>,
                <span title={row.userId}>{row.userName || row.userId}</span>,
                order ? money(row.amount, row.currency) : row.cost,
                <Status value={row.status} />,
                <small className={ui.note}>{stamp(at ?? row.createdAt)}</small>,
              ]
            })}
          />
        )}
      />
      {detail?.scope === scope && (
        <RecordDetail key={scope + ':' + detail.row.id} initial={detail.row}
          transactions={transactions} refreshable={operation === 'billing.orders'}
          userId={person || undefined} close={() => open(active => active === detail ? undefined : active)} />
      )}
    </>
  )
}

export function useLocalOrder(id: string, userId: string | undefined, refreshable = true) {
  const [attempt, retry] = useState(0)
  const [result, set] = useState<{ order: Order; at: number } | 'unavailable' | 'error'>()
  useEffect(() => {
    if (!refreshable) return
    const controller = new AbortController()
    async function refresh() {
      try {
        const response = await siteFetch('/api/actions/billing.orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: id, userId, limit: 1 }),
          signal: controller.signal,
        })
        if ([401, 403, 404].includes(response.status)) {
          if (!controller.signal.aborted) set('unavailable')
          return
        }
        if (!response.ok) throw Error()
        const { items }: { items: Order[] } = await response.json()
        const order = items[0]
        if (!controller.signal.aborted) {
          set(order && order.id === id && (!userId || order.userId === userId)
            ? { order, at: Date.now() } : 'unavailable')
        }
      } catch {
        if (!controller.signal.aborted) set('error')
      }
    }
    void refresh()
    return () => controller.abort()
  }, [id, userId, refreshable, attempt])

  return { result, refresh: () => { set(undefined); retry(n => n + 1) } }
}

function RecordDetail({ initial, transactions, refreshable, userId, close }: {
  initial: Order | Job; transactions: boolean; refreshable: boolean; userId?: string; close: () => void
}) {
  const ask = useConfirmation()
  const { t, run, state: { admin, sandbox } } = useUi()
  const id = initial.id
  const { result, refresh } = useLocalOrder(id, userId, refreshable)
  const current = typeof result === 'object' ? result : undefined
  const detail = refreshable ? current?.order : initial
  return (
    <AdminDialog
      title={transactions ? t('订单详情', 'Order details') : t('任务详情', 'Task details')}
      close={close}
    >
      {refreshable && (
        <>
          <p className="leading-relaxed text-muted-foreground">{t('仅查看本站记录。刷新不访问支付服务商，也不确认渠道的收款或退款结果。',
            'This is the site\'s local record. Refresh does not contact the payment provider or confirm payment or refund there.')}</p>
          <div className={ui.row}>
            <span role="status">{current
              ? t('本地记录读取时间', 'Local record checked') + ': ' + stamp(current.at)
              : result === 'unavailable' ? t('订单不存在或无权查看。', 'This order is unavailable.')
                : result === 'error' ? t('本地记录读取失败，请重试。', 'Could not read the local record. Try again.')
                  : t('正在读取本地记录…', 'Reading the local record…')}</span>
            <AdminButton disabled={!result} onClick={refresh}>
              {t('刷新本地记录', 'Refresh local record')}
            </AdminButton>
          </div>
        </>
      )}
      {detail && (
        <>
          <div className={ui.row}>
            <code>{detail.id}</code>
            <Copy value={detail.id} />
          </div>
          <div className={ui.row}>
            {detail.userName ?? detail.userId}
            <span>{refreshable && <>{t('本地状态', 'Local status')}: </>}<Status value={detail.status} /></span>
          </div>
          <div className={ui.row}>
            {t('创建时间', 'Created')}
            <span>{stamp(detail.createdAt)}</span>
          </div>
          {'planId' in detail ? (
            <>
              <div className={ui.row}>
                {detail.planId}
                <b>{money(detail.amount, detail.currency)}</b>
              </div>
              {admin && (
                <div className={ui.row}>
                  {detail.planName ?? detail.planId}
                  <span>
                    {detail.credits} {t('积分', 'credits')}
                  </span>
                </div>
              )}
              {detail.paymentProvider && (
                <div className={ui.row}>
                  {t('支付渠道', 'Provider')}
                  <b>{detail.paymentProvider}</b>
                </div>
              )}
              {refreshable && <p className="leading-relaxed text-muted-foreground">{providerCheck(detail.paymentProvider, t)}</p>}
              {detail.paidAt && (
                <div className={ui.row}>
                  {refreshable ? t('本地入账时间', 'Recorded payment time') : t('支付时间', 'Paid')}
                  <span>{stamp(detail.paidAt)}</span>
                </div>
              )}
              {detail.refundedAt && (
                <div className={ui.row}>
                  {refreshable ? t('本地退款时间', 'Recorded refund time') : t('退款时间', 'Refunded')}
                  <span>{stamp(detail.refundedAt)}</span>
                </div>
              )}
              {refreshable && admin && !sandbox && ['stripe', 'creem', 'paypal', 'wechat', 'alipay'].includes(detail.paymentProvider ?? '') && detail.status !== 'pending' &&
                <PaymentRefund key={detail.id} order={detail} refresh={refresh} />}
              {admin && sandbox && detail.status === 'paid' && (
                <AdminButton
                  onClick={async () =>
                    (await ask(t('确认全额退款？', 'Refund entire order?'))) &&
                    run('billing.refund', { orderId: detail.id }, close)
                  }
                >
                  {t('退款', 'Refund')}
                </AdminButton>
              )}
            </>
          ) : (
            <>
              <div className={ui.row}>
                {detail.kind} · {detail.provider || '—'}
                <span>
                  {detail.cost} {t('积分', 'credits')}
                </span>
              </div>
              {detail.finishedAt && (
                <div className={ui.row}>
                  {t('完成时间', 'Finished')}
                  <span>{stamp(detail.finishedAt)}</span>
                </div>
              )}
            </>
          )}
        </>
      )}
    </AdminDialog>
  )
}

function providerCheck(provider: string | undefined, t: (zh: string, en: string) => string) {
  const dashboard = {
    stripe: ['Stripe 后台', 'the Stripe Dashboard'],
    creem: ['Creem 后台', 'the Creem Dashboard'],
    paypal: ['PayPal 商户后台', 'the PayPal merchant dashboard'],
    alipay: ['支付宝商家平台', 'the Alipay merchant platform'],
    wechat: ['微信支付商户平台', 'the WeChat Pay merchant platform'],
  }
  const channel = provider && Object.hasOwn(dashboard, provider)
    ? dashboard[provider as keyof typeof dashboard] : undefined
  return channel
    ? t('要确认实际收款或退款，请到 ' + channel[0] + ' 核对原交易、金额和币种。',
      'To confirm a payment or refund, check the original transaction, amount and currency in ' + channel[1] + '.')
    : t('本站未记录可识别的支付渠道。如果是真实付款，请从原支付凭证确认渠道，再在商户后台核对。',
      'The local record has no recognized payment provider. For a real payment, identify the provider from the original receipt and check its merchant dashboard.')
}
// @end

export function UserDetails({ id, close }: { id: string; close: () => void }) {
  const { t, state } = useUi()
  const [target, set] = useState<User>()
  const [error, fail] = useState('')
  const [retry, repeat] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fail('')
    void siteFetch('/api/actions/admin.accounts', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: id, limit: 1 }),
    }).then(async (res) => {
      const result = await res.json()
      if (!res.ok) throw Error(result.error)
      if (!controller.signal.aborted) {
        if (!result.items.length) fail('404')
        else set(result.items[0])
      }
    }).catch((err) => { if (!controller.signal.aborted) fail(err.message) })
    return () => controller.abort()
  }, [id, state, retry])
  if (!target || error) return (
    <AdminDialog title={t('用户详情', 'User details')} close={close}>
      {error ? (
        <AdminButton onClick={() => repeat(retry + 1)}>{t('加载失败，重试', 'Failed to load. Retry')}</AdminButton>
      ) : <Busy />}
    </AdminDialog>
  )
  return <AccountPanel target={target} close={close} />
}

function AccountPanel({ target, close }: { target: User; close: () => void }) {
  const ask = useConfirmation()
  const {
    state: { user, admin },
    t,
    run,
    notify,
  } = useUi()
  const [tab, select] = useState('history')
  const canReset=!!admin?.auth?.resetPassword && !!user && target.id!==user.id && target.role==='user' && !target.disabledAt
  const tabs = [
    ['history', t('时间线', 'Timeline')],
    ...(enabled('billing') ? [['rights', t('权益', 'Benefits')], ['orders', t('订单', 'Orders')]] : []), // @only billing
    ...(enabled('ai') ? [['tasks', t('任务', 'Tasks')]] : []), // @only ai
  ]
  function done() {
    notify(t('权益已发放', 'Benefits granted'))
    select('history')
  }
  return (
    <AdminDialog wide close={close} title={target.name}>
      <div className={ui.row}>
        <div>
          {target.email} <AccessLevel level={target.accessLevel}/>
          <small className={ui.note}>{target.id}</small>
        </div>
        <Copy value={target.id} />
      </div>
      <div className={ui.group}>
        {/* @module billing */}
        {enabled('billing') && (
          <>
            {!product.lifetime && <AdminButton variant="secondary" onClick={() => select('credits')}>
              <Coins />
              {t('发放积分', 'Grant credits')}
            </AdminButton>}
            <AdminButton onClick={() => select('member')}>
              <Gift />
              {t('赠送会员', 'Gift membership')}
            </AdminButton>
          </>
        )}
        {/* @end */}
        {target.id !== user?.id && (
          <>
            {canReset && <AdminButton onClick={()=>select('password')}>{t('重置账户密码','Reset account password')}</AdminButton>}
            <AdminButton
              onClick={async () =>
                (await ask(
                  t(
                    '确认变更此账户权限？现有令牌与会话将失效。',
                    'Change role and revoke active sessions and keys?',
                  ),
                )) && run('user.update', { id: target.id, role: target.role === 'admin' ? 'user' : 'admin' })
              }
            >
              {target.role === 'admin' ? t('取消管理员', 'Remove admin') : t('设为管理员', 'Make admin')}
            </AdminButton>
            <AdminButton
              onClick={async () =>
                (await ask(
                  t(
                    '确认变更账户状态？现有令牌与会话将失效。',
                    'Change status and revoke active sessions and keys?',
                  ),
                )) && run('user.update', { id: target.id, disabled: !target.disabledAt })
              }
            >
              {target.disabledAt ? t('启用', 'Enable') : t('禁用', 'Disable')}
            </AdminButton>
          </>
        )}
      </div>
      {canReset && tab==='password' && <OperatorPassword key={target.id} userId={target.id} name={target.name} close={()=>select('history')}/>}
      <Tabs value={tabs.some(([id]) => id === tab) ? tab : null} onValueChange={value => { if (typeof value === 'string') select(value) }}>
        <TabsList aria-label={t('账户详情','Account details')}>
          {tabs.map(([id,label]) => <TabsTrigger key={id} value={id}>{label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="history">{tab === 'history' && <AdminList<Event>
          operation="admin.timeline" placeholder={t('搜索事件类型、对象编号或正文','Search event, object ID or text')} userId={target.id} pageSize={5} render={items => <History events={items}/>}/>}</TabsContent>
        {/* @module billing */}
        <TabsContent value="rights">{tab === 'rights' && <Rights userId={target.id}/>}</TabsContent>
        <TabsContent value="orders">{tab === 'orders' && <Records operation="billing.orders" userId={target.id}/>}</TabsContent>
        {/* @module ai */}
        <TabsContent value="tasks">{tab === 'tasks' && <Records operation="ai.tasks" userId={target.id}/>}</TabsContent>
        {/* @end */}
        {/* @end */}
      </Tabs>
      {/* @module billing */}
      {tab === 'credits' ? (
        <div className={ui.stack}>
        <form
          className={ui.stack}
          onSubmit={(e) => {
            const { amount, days, reason } = values(e)
            void run(
              'credits.grant',
              { userId: target.id, amount: +amount, days: days ? +days : undefined, reason: reason || undefined },
              done,
            )
          }}
        >
          <label className={ui.label}>
            {t('积分', 'Credits')}
            <Input name="amount" type="number" min="1" max="1000000" required />
          </label>
          <label className={ui.label}>
            {t('有效期（天）', 'Valid for (days)')}
            <Input name="days" type="number" min="1" max="3650" />
          </label>
          <label className={ui.label}>
            {t('原因', 'Reason')}
            <Input name="reason" maxLength={200} />
          </label>
          <Send>{t('确认发放', 'Confirm grant')}</Send>
        </form>
        <details className="rounded-control border border-border p-3">
          <summary className="cursor-pointer text-sm font-semibold">{t('扣除可用积分','Deduct available credits')}</summary>
          <form className={ui.stack+' pt-3'} onSubmit={e=>{
            const { deduction, reason }=values(e)
            void run('credits.deduct',{userId:target.id,amount:+deduction,reason},done)
          }}>
            <p className={ui.note}>{t('只扣可用余额，不影响在途预占，不产生负余额。','Uses available credits only. Pending reservations and other grants are not canceled.')}</p>
            <label className={ui.label}>{t('扣除积分','Credits to deduct')}<Input name="deduction" type="number" min="1" max="1000000" required/></label>
            <label className={ui.label}>{t('扣除原因','Reason for deduction')}<Input name="reason" maxLength={200} required /></label>
            <Send>{t('确认扣除','Confirm deduction')}</Send>
          </form>
        </details>
        </div>
      ) : tab === 'member' ? (
        <form
          className={ui.stack}
          onSubmit={async (e) => {
            const { planId, memberDays } = values(e)
            if (
              (await ask(
                product.lifetime ? t('确认赠送此账户限时会员？','Grant temporary access to this account?') : t('确认赠送会员并发放完整套餐积分？', 'Grant this membership and its full credit allowance?'),
              ))
            )
              void run('billing.gift', { userId: target.id, planId, memberDays: +memberDays }, done)
          }}
        >
          <MemberFields />
          <Send>{t('确认赠送', 'Confirm gift')}</Send>
        </form>
      ) : null}
      {/* @end */}
    </AdminDialog>
  )
}
export function People() {
  const { t } = useUi()
  const [id, select] = useState('')
  return (
    <>
      <AdminList<Person>
        operation="admin.accounts"
        placeholder={t('搜索昵称、编号或完整邮箱', 'Search by name, ID or full email')}
        labels={['verified', 'unverified', 'disabled']}
        render={(page) => (
          <Table
            columns={[
              t('用户', 'User'),
              t('角色', 'Role'),
              ...(product.lifetime ? [t('会员权益','Access')] : []),
              t('账户状态', 'Account status'),
              t('注册日期', 'Joined'),
              t('操作', 'Actions'),
            ]}
            rows={page.map((u) => [
              <div>
                <AdminButton variant="ghost" className="h-auto min-h-0 px-1 py-1 text-left" onClick={() => select(u.id)}>
                  {u.name}
                </AdminButton>
                <small className={ui.note}>{u.maskedEmail}</small>
              </div>,
              u.role === 'admin' ? t('管理员', 'Admin') : t('用户', 'User'),
              ...(product.lifetime ? [<AccessLevel level={u.accessLevel}/>] : []),
              <Status
                value={
                  u.disabledAt
                    ? 'disabled'
                    : u.verified
                      ? 'verified'
                      : 'unverified'
                }
              />,
              date(u.createdAt),
              <AdminButton onClick={() => select(u.id)}>{t('查看详情', 'Details')}</AdminButton>,
            ])}
          />
        )}
      />
      {id && <UserDetails id={id} close={() => select('')} />}
    </>
  )
}

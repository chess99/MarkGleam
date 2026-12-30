import { Link } from './navigation'
import { useConfirmation } from '../components/ui/confirmation'
import { OperatorPassword } from './OperatorPassword'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../components/ui/tabs'
import { adminStyle as ui, AdminButton, AdminDialog } from '../components/blocks/admin-controls'
import { Suspense, useEffect, useState } from 'react'
import { AdminList, Table } from './AdminList'
import { enabled, product } from '../product'
import { uiModules } from './routes'
import { siteFetch, Busy, Copy, Status, date, stamp, useUi, type User, type Timeline } from './common'

const userTabs = uiModules.flatMap(module => module.userTabs ?? [])
type Person = User & { maskedEmail: string }
function AccessLevel({level}:{level: User['accessLevel']}) {
  const {t} = useUi()
  if (!level) return null
  return <span className="text-sm font-medium">{level==='lifetime' ? t('永久会员','Lifetime')
    : level==='member' ? t('限时会员','Member') : level==='trial' ? t('试用中','Trial')
    : level==='disabled' ? t('停用','Disabled') : t('免费版','Free')}</span>
}
export function History({ events, inspect }: { events: Timeline[]; inspect?: (id: string) => void }) {
  const { t, state } = useUi()
  const admin = Boolean(state.admin)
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
              {enabled('billing') && admin && item.context.kind.startsWith('order.') && item.context.resourceId &&
                <Link className="underline" to="/admin/orders" search={{'billing.orders.q':item.context.resourceId}}>{t('查看订单','View order')}</Link>}
              {enabled('billing') && !product.lifetime && admin && item.context.kind.startsWith('credits.') && item.userId &&
                <Link className="underline" to="/admin/credits" search={{'billing.creditLedger.q':item.userId}}>{t('查看积分','View credits')}</Link>}
              {enabled('support') && admin && item.context.kind.startsWith('ticket.') && item.context.resourceId &&
                <Link className="underline" to="/admin/tickets" search={{'ticket.list.q':item.context.resourceId}}>{t('查看工单','View ticket')}</Link>}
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
    state: { user, admin, sandbox },
    t,
    run,
    busy,
  } = useUi('user.update')
  const [tab, select] = useState('history')
  const canReset=!!admin?.auth?.resetPassword && !!user && target.id!==user.id && target.role==='user' && !target.disabledAt
  const tabs = [
    ['history', t('时间线', 'Timeline')],
    ...userTabs.map(([key, zh, en]) => [key, t(zh, en)]),
  ]
  const tools = { tab, target, select }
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
        {uiModules.map(({ feature, UserActions }) => UserActions && (
          <Suspense key={feature} fallback={null}><UserActions {...tools} /></Suspense>
        ))}
        {target.id !== user?.id && (
          <>
            {canReset && <AdminButton onClick={()=>select('password')}>{t('重置账户密码','Reset account password')}</AdminButton>}
            {(target.role === 'admin' || (sandbox || target.verified) && !target.disabledAt) && <AdminButton
              disabled={busy}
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
            </AdminButton>}
            <AdminButton disabled={busy}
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
        <TabsContent value="history">{tab === 'history' && <AdminList<Timeline>
          operation="admin.timeline" placeholder={t('搜索事件类型、对象编号或正文','Search event, object ID or text')} userId={target.id} pageSize={5} render={items => <History events={items}/>}/>}</TabsContent>
        {userTabs.map(([id, , , Panel]) => (
          <TabsContent key={id} value={id}>{tab === id && <Panel userId={target.id} />}</TabsContent>
        ))}
      </Tabs>
      {uiModules.map(({ feature, UserTools }) => UserTools && (
        <Suspense key={feature} fallback={<Busy />}><UserTools {...tools} /></Suspense>
      ))}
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

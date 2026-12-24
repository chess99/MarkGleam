import { useConfirmation } from '../components/ui/confirmation'
import { Input, Textarea } from '../components/ui/input'
import { adminStyle as ui, AdminButton, AdminDialog } from '../components/blocks/admin-controls'
import { useState } from 'react'
import { Plus, ShieldCheck, Users } from 'lucide-react'
import { AdminList, Table } from './AdminList'
import { History } from './AdminPeople'
import { Tickets } from './Support' // @only support
import { Copy, Send, Status, date, useUi, values, type Ticket, type User, type State } from './common'

export type Role = {
  id: string
  name: string
  revision: number
  memberCount: number
  scopes: string[]
  updatedAt: number
}
type Person = Pick<User, 'id' | 'name' | 'role' | 'verified' | 'createdAt'> & { maskedEmail: string }
type Activity = State['data']['timeline'][number]

const sectionScopes: Record<string, string[]> = {
  overview: ['site.health'],
  users: ['admin.users'],
  timeline: ['admin.timeline'],
  tasks: ['ai.tasks'], // @only ai
  // @module billing
  cohorts: ['billing.signupCohorts'],
  period: ['billing.periodReport'],
  subscriptions: ['billing.subscriptions'],
  credits: ['billing.creditLedger'],
  orders: ['billing.orders'],
  payments: ['billing.payments'],
  refunds: ['billing.refunds'],
  // @end
  tickets: ['ticket.list', 'ticket.respond', 'ticket.resolve', 'ticket.reopenAny'], // @only support
  posts: ['post.publish', 'post.remove'], // @only content
}
export function canVisit(id: string, permissions: string[]) {
  return sectionScopes[id]?.some((scope) => permissions.includes(scope)) ?? false
}

const names: Record<string, [string, string]> = {
  'admin.users': ['查看脱敏用户资料', 'View masked users'],
  'admin.timeline': ['查看用户时间线', 'View user history'],
  'site.health': ['查看站点健康状态', 'View site health'],
  'ai.tasks': ['查询生成任务', 'View generation tasks'], // @only ai
  // @module billing
  'billing.signupCohorts': ['查看注册同期群（仅网页）', 'Read signup cohorts (web only)'],
  'billing.periodReport': ['查看入账期间对比', 'Read financial period comparisons'],
  'billing.subscriptions': ['查看订阅台账（仅网页）', 'Read subscription register (web only)'],
  'billing.creditLedger': ['查看积分流水（仅网页）', 'Read credit ledger (web only)'],
  'billing.orders': ['查询订单', 'View orders'],
  'billing.payments': ['查询支付记录', 'View payments'],
  'billing.refunds': ['查询退款记录', 'View refunds'],
  // @end
  // @module support
  'ticket.list': ['查看工单及正文', 'Read support requests'],
  'ticket.respond': ['回复工单', 'Reply to tickets'],
  'ticket.resolve': ['关闭工单', 'Close tickets'],
  'ticket.reopenAny': ['重开工单','Reopen tickets'],
  // @end
  // @module content
  'post.publish': ['发布与编辑文章', 'Publish and edit posts'],
  'post.remove': ['移除文章', 'Remove posts'],
  // @end
}

function EditRole({ role, close }: { role?: Role; close: () => void }) {
  const ask = useConfirmation()
  const {
    run,
    t,
    state: { permissions = [] },
    notify,
  } = useUi()
  const [scopes, select] = useState(role?.scopes ?? [])
  const groups = [
    [t('站点运维', 'Site operations'), ['site']],
    [t('用户与任务', 'Users and tasks'), ['admin', 'ai']],
    [t('交易记录', 'Transactions'), ['billing']],
    [t('客户支持', 'Support'), ['ticket']],
    [t('内容管理', 'Content'), ['post']],
  ] as const
  const knownPrefixes = new Set<string>(groups.flatMap(([, prefixes]) => [...prefixes]))
  const prefix = (name: string) => name.split('.')[0]
  const sections = [
    ...groups.map(([label, prefixes]) => ({ label, group: permissions.filter(s => prefixes.some(p => p === prefix(s))) })),
    { label: t('其他权限', 'Other permissions'), group: permissions.filter(s => !knownPrefixes.has(prefix(s))) },
  ]
  return (
    <AdminDialog wide close={close} title={role ? t('编辑权限组', 'Edit role') : t('新建权限组', 'Create role')}>
      <form
        className={ui.stack}
        onSubmit={async (e) => {
          const { name } = values(e)
          const removing = role?.scopes.some((s) => !scopes.includes(s))
          if (
            removing &&
            !(await ask(
              t(
                '减少权限会同步收回成员不再拥有的令牌范围和待审批请求，确定保存？',
                'Removing access may revoke token scopes and pending requests. Save changes?',
              ),
            ))
          )
            return
          void run('role.save', { id: role?.id, name, scopes, revision: role?.revision }, () => {
            close()
            notify(t('权限组已保存', 'Role saved'))
          })
        }}
      >
        <label className={ui.label}>
          {t('权限组名称', 'Role name')}
          <Input name="name" autoComplete="off" required maxLength={60} defaultValue={role?.name} />
        </label>
        {sections.map(({label, group}) => {
          return group.length ? (
            <fieldset key={label} className="grid min-w-0 gap-2 rounded-control border border-border p-4">
              <legend className="px-1 text-sm font-semibold">{label}</legend>
              {group.map((s) => (
                <label className="flex cursor-pointer items-start gap-2.5" key={s}>
                  <input
                    type="checkbox" className="size-4 shrink-0 accent-primary"
                    name="scope"
                    value={s}
                    checked={scopes.includes(s)}
                    onChange={(e) =>
                      select(e.target.checked ? [...scopes, s] : scopes.filter((v) => v !== s))
                    }
                  />
                  <span>
                    {names[s] ? <>{t(...names[s])}<small className={ui.note}>{s}</small></> : s}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null
        })}
        {/* @module support */}
        {!scopes.includes('ticket.list') && scopes.some((scope) => scope.startsWith('ticket.')) && (
          <small className={ui.note}>
            {t(
              '未授予查看工单权限，成员需输入工单编号才能处理。',
              'Without ticket read access, members need a ticket ID to act.',
            )}
          </small>
        )}
        {/* @end */}
        <Send disabled={!scopes.length}>
          {t('保存权限组', 'Save role')} · {scopes.length}
        </Send>
      </form>
    </AdminDialog>
  )
}

function Members({ role, close }: { role: Role; close: () => void }) {
  const ask = useConfirmation()
  const {
    state: { sandbox },
    run,
    busy,
    t,
    notify,
  } = useUi()
  return (
    <AdminDialog wide close={close} title={role.name + ' · ' + t('成员', 'Members')}>
      <small className={ui.note}>
        {t(
          '成员权限由已加入的权限组合并。移除成员后，其他组授予的相同权限仍然保留。',
          'Members keep permissions granted by their other roles.',
        )}
      </small>
      <AdminList<User & { member: boolean }>
        operation="admin.accounts"
        roleId={role.id}
        pageSize={6}
        placeholder={t('查找昵称、邮箱或编号', 'Search name, email or ID')}
        render={(items) => (
          <div className={ui.list}>
            {items.map((u) => {
              const member = Boolean(u.member)
              const reason = u.disabledAt
                ? t('已停用', 'Disabled')
                : !sandbox && !u.verified
                  ? t('未验证', 'Unverified')
                  : ''
              return (
                <div key={u.id} className={ui.row}>
                  <div>
                    <b>{u.name}</b>
                    <small className={ui.note}>{u.email}</small>
                  </div>
                  {!member && reason ? (
                    <small className={ui.note}>{reason}</small>
                  ) : (
                    <AdminButton
                      disabled={busy}
                      variant={member ? 'outline' : 'secondary'}
                      onClick={async () => {
                        const action = member ? t('移除权限', 'Remove access') : t('授予权限', 'Grant access')
                        if (!(await ask(action + ' · ' + role.name + ' · ' + u.email + '?'))) return
                        void run(
                          'role.assign',
                          { id: role.id, userId: u.id, assigned: !member, revision: role.revision },
                          () => notify(t('成员已更新', 'Membership updated')),
                        )
                      }}
                    >
                      {member ? t('移除成员', 'Remove member') : t('添加成员', 'Add member')}
                    </AdminButton>
                  )}
                </div>
              )
            })}
          </div>
        )}
      />
    </AdminDialog>
  )
}

export function Roles() {
  const ask = useConfirmation()
  const {
    state: { admin },
    run,
    t,
  } = useUi()
  const [editing, edit] = useState<string>(),
    [roster, members] = useState('')
  const roles = admin?.roles ?? [],
    role = roles.find((r) => r.id === roster)
  return (
    <>
      <div className={ui.row}>
        <p className="leading-relaxed text-muted-foreground">{t('给普通账户分配具体操作权限。', 'Delegate specific operations to standard accounts.')}</p>
        <AdminButton variant="default" onClick={() => edit('')}>
          <Plus />
          {t('新建权限组', 'Create role')}
        </AdminButton>
      </div>
      <AdminList<Role>
        operation="admin.roles"
        placeholder={t('搜索权限组或操作', 'Find a role or operation')}
        render={(page) => (
          <div className={ui.list}>
            {page.map((r) => (
              <div className={ui.row} key={r.id}>
                <div>
                  <b>
                    <ShieldCheck /> {r.name}
                  </b>
                  <small className={ui.note}>
                    {r.scopes.length} {t('项权限', 'permissions')} · {date(r.updatedAt)}
                  </small>
                </div>
                <div className={ui.group}>
                  <AdminButton onClick={() => members(r.id)}>
                    <Users />
                    {t('成员', 'Members')} · {r.memberCount}
                  </AdminButton>
                  <AdminButton onClick={() => edit(r.id)}>{t('编辑', 'Edit')}</AdminButton>
                  <AdminButton
                    onClick={async () =>
                      (await ask(
                        t('确定撤销此权限组和所有成员的关联授权？', 'Revoke this role and all associated access?'),
                      )) && run('role.revoke', { id: r.id, revision: r.revision })
                    }
                  >
                    {t('撤销', 'Revoke')}
                  </AdminButton>
                </div>
              </div>
            ))}
          </div>
        )}
      />
      {editing !== undefined && (
        <EditRole role={roles.find((r) => r.id === editing)} close={() => edit(undefined)} />
      )}
      {role && <Members role={role} close={() => members('')} />}
    </>
  )
}

// @module support
export function TeamTickets() {
  const ask = useConfirmation()
  const {
    state: { permissions = [] },
    t,
    run,
  } = useUi()
  const list = permissions.includes('ticket.list')
  const canReply = permissions.includes('ticket.respond')
  const canClose = permissions.includes('ticket.resolve')
  if (!list)
    return (
      <form
        className={ui.section}
        onSubmit={async (e) => {
          const { id, body } = values(e)
          if (canReply) void run('ticket.respond', { id, body })
          else if (canClose && (await ask(t('确认关闭工单？', 'Close ticket?')))) void run('ticket.resolve', { id })
        }}
      >
        <label className={ui.label}>
          {t('工单编号', 'Ticket ID')}
          <Input name="id" required />
        </label>
        {canReply && (
          <label className={ui.label}>
            {t('回复内容', 'Reply')}
            <Textarea name="body" required maxLength={4000} />
          </label>
        )}
        <div className={ui.group}>
          <Send>{canReply ? t('回复', 'Reply') : t('关闭工单', 'Close ticket')}</Send>
          {canReply && canClose && (
            <AdminButton
              type="button"
              onClick={async (e) => {
                const id = new FormData(e.currentTarget.form!).get('id')
                if (id && (await ask(t('确认关闭工单？', 'Close ticket?')))) void run('ticket.resolve', { id })
              }}
            >
              {t('关闭工单', 'Close ticket')}
            </AdminButton>
          )}
        </div>
      </form>
    )
  return (
    <AdminList<Ticket>
      operation="ticket.list"
      labels={['open', 'replied', 'closed']}
      placeholder={t('搜索工单编号或主题', 'Search ticket IDs or subjects')}
      render={(page) => (
        <div className="grid divide-y divide-border">
          <Tickets tickets={page} admin delegated />
        </div>
      )}
    />
  )
}
// @end

export function TeamUsers() {
  const {
    t,
    state: { permissions = [] },
  } = useUi()
  const [id, select] = useState('')
  return (
    <>
      <AdminList<Person>
        operation="admin.users"
        labels={['verified', 'unverified']}
        placeholder={t('搜索昵称、编号或完整邮箱', 'Search by name, ID or full email')}
        render={(items) => (
          <Table
            columns={[
              t('用户', 'User'),
              t('角色', 'Role'),
              t('注册日期', 'Joined'),
              t('状态', 'Status'),
              t('编号', 'ID'),
            ]}
            rows={items.map((u) => [
              <div>
                {u.name}
                <small className={ui.note}>{u.maskedEmail}</small>
              </div>,
              u.role,
              date(u.createdAt),
              <Status value={u.verified ? 'verified' : 'unverified'} />,
              <div className={ui.group}>
                <Copy value={u.id} />
                {permissions.includes('admin.timeline') && (
                  <AdminButton onClick={() => select(u.id)}>{t('时间线', 'Timeline')}</AdminButton>
                )}
              </div>,
            ])}
          />
        )}
      />
      {id && (
        <AdminDialog wide close={() => select('')} title={t('用户时间线', 'User timeline')}>
          <TeamHistory selected={id} />
        </AdminDialog>
      )}
    </>
  )
}
export function TeamHistory({ selected }: { selected?: string }) {
  const { t } = useUi()
  const [id, select] = useState(selected ?? '')
  return (
    <>
      {!selected && (
        <form className={ui.group} onSubmit={(e) => select(values(e).id.trim())}>
          <Input name="id" required placeholder={t('用户编号', 'User ID')} />
          <Send variant="dark">{t('查询', 'Search')}</Send>
        </form>
      )}
      {id && (
        <AdminList<State['data']['timeline'][number]>
          key={id}
          operation="admin.timeline"
          placeholder={t('搜索事件类型或正文','Search event type or text')}
          userId={id}
          render={(items) => <History events={items} />}
        />
      )}
    </>
  )
}

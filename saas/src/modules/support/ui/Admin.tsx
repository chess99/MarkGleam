import { useConfirmation } from '../../../components/ui/confirmation'
import { Input, Textarea } from '../../../components/ui/input'
import { adminStyle as ui, AdminButton } from '../../../components/blocks/admin-controls'
import { AdminList } from '../../../ui/AdminList'
import { Tickets } from './Support'
import type { Ticket } from '../domain/model'
import { Send, useUi, values } from '../../../ui/common'
import type { PanelProps } from '../../../ui/module'

function TeamTickets() {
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
          <Send operation={canReply ? 'ticket.respond' : 'ticket.resolve'}>
            {canReply ? t('回复', 'Reply') : t('关闭工单', 'Close ticket')}
          </Send>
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

export default function SupportPanel({ initial }: PanelProps) {
  const {
    t,
    state: { admin },
  } = useUi()
  if (!admin) return <TeamTickets />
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
}

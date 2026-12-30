import { SettingsLayout as Layout } from '../../../ui/SettingsLayout'
import { useLocation } from '@tanstack/react-router'
import { ChevronDown } from 'lucide-react'
import { paperStyle } from '../../../components/blocks/document-page'
import { Button, buttonVariants } from '../../../components/ui/button'
import { Input, Textarea } from '../../../components/ui/input'
import type { Ticket } from '../domain/model'
import { useHistoryPage, useRemote, Busy, Empty, Retry, Send, Status, stamp, useUi, values } from '../../../ui/common'
import { Link } from '../../../ui/navigation'

import { TicketFiles } from './TicketFiles'

const field = 'grid gap-1.5 text-sm font-semibold [&_input]:font-normal [&_textarea]:font-normal'

export function Support() {
  const { t, state } = useUi()
  const param = useLocation({select:l=>new URLSearchParams(l.searchStr).get('ticket')})
  const focused = param && /^[a-zA-Z0-9_-]{1,128}$/.test(param) ? param : undefined
  const record = useRemote<{items:Ticket[]}>(focused ? 'actions/my.tickets' : '',{id:focused,limit:1},state)
  return (
    <Layout title={t('支持工单', 'Support')} action={focused &&
      <Link className={buttonVariants({variant:'outline'})} to="/settings/tickets">{t('全部工单','All tickets')}</Link>}>
      {!focused ? <TicketHistory /> : record.error ? <Retry {...record} /> : !record.value ? <Busy />
        : record.value.items.length ? <Tickets tickets={record.value.items} focused={focused} />
        : <Empty>{t('无法查看该工单。','That ticket is not available.')}</Empty>}
    </Layout>
  )
}

function TicketHistory() {
  const { t } = useUi()
  const tickets = useHistoryPage('tickets', t('我的工单', 'My tickets'))
  return <>
    <Tickets tickets={tickets.items} onOpen={tickets.first} />
    {tickets.pager}
  </>
}

export function Tickets({
  tickets,
  onOpen,
  admin = false,
  delegated = false,
  focused,
}: {
  tickets: (Ticket & {email?: string})[]
  onOpen?: () => void
  admin?: boolean
  delegated?: boolean
  focused?: string
}) {
  const { state, run, t, notify, busy } = useUi('ticket.open', 'ticket.reply', 'ticket.respond', 'ticket.resolve', 'ticket.close', 'ticket.reopenAny', 'ticket.reopen')
  const canReply = !delegated || state.permissions?.includes('ticket.respond')
  const canClose = !delegated || state.permissions?.includes('ticket.resolve')
  const canReopen = !delegated || state.permissions?.includes('ticket.reopenAny')
  return (
    <div className="grid min-w-0 gap-4">
      {!admin && !focused && (
        <form
          id="new-ticket" data-slot="ticket-create"
          className={paperStyle + ' grid gap-4'}
          onSubmit={(e) => {
            const form = e.currentTarget
            void run('ticket.open', values(e), () => {
              form.reset()
              onOpen?.()
              notify(state.uploads?.tickets
                ? t('工单已提交，展开工单可补充截图。','Ticket opened. Expand it to add screenshots.')
                : t('工单已提交', 'Ticket opened'))
            })
          }}
        >
          <h2 className="text-lg font-bold tracking-tight">{t('新建工单', 'New ticket')}</h2>
          <label className={field}>
            {t('主题', 'Subject')}
            <Input
              name="subject"
              maxLength={200}
              placeholder={t('简要说明遇到的问题', 'Briefly describe the issue')}
              required
            />
          </label>
          <label className={field}>
            {t('问题描述', 'Message')}
            <Textarea
              name="body"
              rows={5}
              maxLength={4000}
              placeholder={t(
                '可附上订单编号、操作步骤和错误提示。请勿提供密码或验证码。',
                'Include the order ID, steps and any errors. Leave out passwords and verification codes.',
              )}
              required
            />
          </label>
          <div><Send operation="ticket.open">{t('提交工单', 'Open ticket')}</Send></div>
        </form>
      )}
      {!admin && !focused && tickets.length > 0 && <h2 className="mt-2 text-lg font-bold tracking-tight">{t('我的工单', 'My tickets')}</h2>}
      {tickets.map(({ subject, status, messages, id, userId, email }) => (
        <details className="group/ticket min-w-0 rounded-card border border-border bg-card" key={id} ref={node=>{if(node && focused===id && !node.dataset.focused){node.open=true;node.dataset.focused="true"}}}>
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 rounded-card p-4 text-left hover:bg-muted sm:px-6 [&::-webkit-details-marker]:hidden">
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open/ticket:rotate-180 motion-reduce:transition-none" />
            <span className="min-w-0 flex-1 font-semibold">{subject}</span>
            <Status value={status} />
            {delegated && <small className="text-xs text-muted-foreground">{id}</small>}
            {admin && email && <small className="text-xs text-muted-foreground">{email}</small>}
          </summary>
          <div className="grid gap-4 border-t border-border p-4 sm:px-6">
            {messages.map((m, i) => (
              <article key={i} data-slot="ticket-message" className={'grid gap-2 rounded-control px-4 py-3 ' + (m.userId === userId ? 'bg-muted' : 'bg-accent')}>
                <small className="font-semibold text-muted-foreground">
                  {m.userId === userId ? (admin ? t('用户', 'User') : t('我', 'You')) : t('客服', 'Support')} · {stamp(m.createdAt)}
                </small>
                <div className="whitespace-pre-wrap leading-relaxed">{m.body}</div>
              </article>
            ))}
            {state.uploads?.tickets && (!delegated || canReply) && <TicketFiles id={id} writable={status!=='closed'}/>}
            {status !== 'closed' && (canReply || canClose) && (
              <form
                data-slot="ticket-response"
                className="grid gap-3"
                onSubmit={(e) => {
                  const form = e.currentTarget
                  if (canReply)
                    void run(delegated ? 'ticket.respond' : 'ticket.reply', { ...values(e), id }, () =>
                      form.reset(),
                    )
                  else e.preventDefault()
                }}
              >
                {canReply && (
                  <label className={field}>{t('回复内容', 'Reply')}
                    <Textarea
                      name="body"
                      maxLength={4000}
                      placeholder={t('回复此工单…', 'Reply to this ticket…')}
                      required
                    />
                  </label>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {canReply && <Send operation={delegated ? 'ticket.respond' : 'ticket.reply'}>{t('回复', 'Reply')}</Send>}
                  {canClose && (
                    <Button
                      variant="outline" disabled={busy}
                      onClick={() => run(delegated ? 'ticket.resolve' : 'ticket.close', { id })}
                    >
                      {t('关闭工单', 'Close ticket')}
                    </Button>
                  )}
                </div>
              </form>
            )}
            {status === 'closed' && canReopen && <div>
              <Button variant="outline" disabled={busy}
                onClick={()=>run(admin?'ticket.reopenAny':'ticket.reopen',{id})}>{t('重开工单','Reopen ticket')}</Button>
            </div>}
          </div>
        </details>
      ))}
      {admin && !tickets.length && <Empty />}
    </div>
  )
}

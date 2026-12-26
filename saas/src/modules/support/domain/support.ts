import { failure } from '../../../contracts/messages.ts'
import { check, log, owned, requireItem } from "../../../domain/model.ts"
import type { Context, DomainState, User } from "../../../domain/model.ts"
import { operation, str } from "../../../domain/operation.ts"

const id = str()
const body = str(4000)

function openTicket(s: DomainState, user: User, id: string, operator: boolean) {
  const ticket = requireItem(s.tickets.find(t => t.id === id && (t.userId === user.id || operator)))
  check(ticket.status !== "closed", failure('error.ticket.closed'), 409)
  return ticket
}

function handleTicket(s: DomainState, { user, now, machine }: Context & { user: User },
                      input: { id: string; body?: string }, operator: boolean) {
  const ticket = openTicket(s, user, input.id, operator || (!machine && user.role === "admin"))
  if (input.body !== undefined) {
    ticket.status = ticket.userId === user.id ? 'open' : 'replied'
    ticket.messages ??= []
    ticket.messages.push({ userId: user.id, createdAt: now, body: input.body })
    s.events.push({ eventType: 'ticket.reply', userId: ticket.userId, aggregateId: ticket.id, occurredAt: now,
      facts: machine ? { actorRole: 'agent' } : { actorId: user.id, actorRole: user.id === ticket.userId ? 'customer' : 'support' } })
    log(s, ticket.userId, now, { kind: 'ticket.replied', resourceId: ticket.id }, undefined, ticket.userId === user.id ? undefined : 'title.reply')
  } else {
    ticket.status = "closed"
    log(s, ticket.userId, now, { kind: 'ticket.closed', resourceId: ticket.id }, undefined, 'title.service')
  }
  return {status:ticket.status}
}

function reopen(s:DomainState,c:Context & {user:User},id:string,operator:boolean){
  const ticket=requireItem(s.tickets.find(row=>row.id===id && (operator || row.userId===c.user.id)))
  check(ticket.status==='closed',failure('error.ticket.notClosed'),409)
  ticket.status='open'
  log(s,ticket.userId,c.now,{kind:'ticket.reopened',resourceId:id}, undefined, 'title.service')
  return {status:ticket.status}
}
export const support = [
  operation("user", "ticket.open", "提交工单", { subject: str(200), body }, {}, (s, { user, now }, a) => {
    const row = {
      ...owned(user.id, now), subject: a.subject, status: "open" as const,
      messages: [{ userId: user.id, createdAt: now, body: a.body }],
    }
    s.tickets.unshift(row)
    s.events.push({ eventType: "ticket.open", userId: user.id, aggregateId: row.id, occurredAt: now, facts: { actorId: user.id } })
    log(s, user.id, now, { kind: 'ticket.opened', resourceId: row.id })
    return { id: row.id }
  }),
  operation("user", "ticket.reply", "回复工单", { id, body }, {}, (s, c, a) => handleTicket(s, c, a, false)),
  operation("user","ticket.reopen","重新打开本人工单",{id},{},(s,c,a)=>reopen(s,c,a.id,false)),
  operation("admin","ticket.reopenAny","重新打开指定工单",{id},{},(s,c,a)=>reopen(s,c,a.id,true)),
  operation("user", "ticket.close", "关闭工单", { id }, {}, (s, c, a) => handleTicket(s, c, a, false)),
  operation("admin", "ticket.respond", "客服回复指定工单", { id, body }, {}, (s, c, a) => handleTicket(s, c, a, true)),
  operation("admin", "ticket.resolve", "客服关闭指定工单", { id }, {}, (s, c, a) => handleTicket(s, c, a, true)),
]

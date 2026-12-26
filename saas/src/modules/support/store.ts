import queries from './search.ts'
import { ticketFiles } from './platform/ticket-files.ts'
import { sql } from 'drizzle-orm'
import type { ModuleStore } from '../../platform/module.ts'
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

export default {
  name: 'support',
  search: queries,
  async workspace(q, { needs, first }) {
    if (needs('/settings/tickets')) q.s.domain.tickets = await first('tickets')
  },
  async prepare(q, name, input, id) {
    const d = q.s.domain, item = text(input.id)
    switch (name) {
      case 'ticket.reopen': case 'ticket.reopenAny': case 'ticket.respond': case 'ticket.resolve': case 'ticket.reply': case 'ticket.close':
        d.tickets = await q.owned('tickets', sql`WHERE id=${item}`)
        break
    }
  },
  bind(s, unit) {
    unit.save('tickets', () => s.domain.tickets)
    const existing = new Set(s.domain.tickets.flatMap(ticket => ticket.messages ?? []))
    unit.append('ticketMessages', () => s.domain.tickets.flatMap(ticket =>
      (ticket.messages ?? []).filter(reply => !existing.has(reply)).map(reply =>
        ({id:crypto.randomUUID(),ticketId:ticket.id,...reply}))))
  },
  summary: [
    sql`(SELECT COUNT(*) FROM tickets WHERE status='open') AS tickets`,
  ],
  mediaPaths: ['/api/tickets'],
  async route({ path, store, req, files }) {
    if (path.startsWith('/api/tickets/')) return ticketFiles(store, req, files)
  },
} satisfies ModuleStore

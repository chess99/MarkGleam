import { sql } from 'drizzle-orm'
import { decode, type Repo } from '../../platform/db/repo.ts'
import type { Row } from '../../platform/db/runtime.ts'
import { list, type SearchModule } from '../../platform/db/search-types.ts'

async function ticketMessages(repo: Repo, items: Row[], preview = false) {
  if (!items.length) return
  const tickets = new Map(items.map(t => [t.id, t]))
  for (const item of items) item.messages = []
  const ids = sql.join(items.map(t => sql`${t.id}`), sql`, `)
  const messages = await repo.rows(preview ? sql`SELECT * FROM (
    SELECT ticket_id,user_id,body,created_at,ROW_NUMBER() OVER (PARTITION BY ticket_id ORDER BY created_at DESC,id DESC) AS pos
    FROM ticket_messages WHERE ticket_id IN (${ids})
  ) AS recent WHERE pos<=4 ORDER BY pos DESC` : sql`SELECT ticket_id,user_id,body,created_at FROM ticket_messages
    WHERE ticket_id IN (${ids}) ORDER BY created_at,id`)
  for (const { ticket_id, pos, ...message } of messages) {
    const ticket = tickets.get(ticket_id)!
    if (Number(pos) === 4) ticket.hasEarlier = true
    else (ticket.messages as Row[]).push(decode(message))
  }
}

export default {
  lists: {
    'ticket.list': () => list('tickets', sql`id,user_id,subject,status,created_at`, ['id', 'user_id', 'subject'], {
      account: 'email',
      matchExtra: pattern => sql`EXISTS(SELECT 1 FROM ticket_messages WHERE ticket_id=tickets.id
        AND lower(body) LIKE ${pattern} ESCAPE '!')`,
      hydrate: ticketMessages,
    }),
  },
  history: {
    tickets: {
      source: mine => sql`FROM tickets ${mine}`,
      filter: filter => filter.id ? sql`id=${filter.id}` : undefined,
      hydrate: ticketMessages,
    },
  },
} satisfies SearchModule

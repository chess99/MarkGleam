import { sql } from 'drizzle-orm'
import { list, type SearchModule } from '../../platform/db/search-types.ts'

export default {
  lists: {
    'agent.list': () => list('agent_tokens',
      sql`id,user_id,name,scopes_json,created_at,expires_at,revoked_at,credential_version,service_account_id,key_prefix,last_used_at`,
      ['id', 'user_id', 'name'], {
        account: 'email',
        status: status => status === 'revoked' ? sql`revoked_at IS NOT NULL` :
          sql`revoked_at IS NULL AND expires_at ${status === 'active' ? sql`>` : sql`<=`} ${Date.now()}`,
      }),
    'approval.list': () => list('approvals', sql`id,user_id,agent_id,operation,input_json,quote_json,status,created_at,decided_at,
      (SELECT name FROM agent_tokens WHERE id=approvals.agent_id) AS agent_name`, ['id', 'agent_id', 'operation'], {
      matchExtra: pattern => sql`EXISTS(SELECT 1 FROM agent_tokens WHERE id=approvals.agent_id
        AND lower(name) LIKE ${pattern} ESCAPE '!')`,
    }),
  },
} satisfies SearchModule

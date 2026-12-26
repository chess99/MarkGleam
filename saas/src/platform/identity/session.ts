import { sql } from 'drizzle-orm'

const verified = new WeakMap<Request, () => Promise<string>>()
export function sessionLookup(request: Request, lookup: () => Promise<string>) {
  let pending: Promise<string> | undefined
  verified.set(request, () => pending ??= lookup())
}
// Only identifiers obtained from Better Auth's validated, database-backed session can enter business queries.
export async function sessionId(request: Request) {
  return await verified.get(request)?.() ?? ''
}
export const aliveAt = (pg: boolean, now: number) => pg ? sql`to_timestamp(${now} / 1000.0)` : sql`${now}`
export const activeSession = (pg: boolean, id: string, userId: string, now = Date.now()) =>
  sql`EXISTS (SELECT 1 FROM identity_sessions si JOIN users u ON u.id=si.user_id WHERE si.id=${id} AND si.user_id=${userId} AND si.expires_at>${aliveAt(pg,now)} AND u.provisioned_at IS NOT NULL AND (NOT u.verified OR u.verified_at IS NOT NULL) AND u.disabled_at IS NULL)`

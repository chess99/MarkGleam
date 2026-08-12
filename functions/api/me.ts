import { getServerSession } from '../../worker/auth'
import type { PagesContext } from '../../worker/env'
import { readMembership } from '../../worker/membership'

export const onRequestGet = async ({ env, request }: PagesContext) => {
  const session = await getServerSession(env, request)
  if (!session) return Response.json({ user: null, membership: null })
  return Response.json({
    user: session.user,
    membership: await readMembership(env, session.user.id),
  })
}

import { getServerSession } from '../../../worker/auth'
import type { PagesContext } from '../../../worker/env'
import { claimPromotion } from '../../../worker/membership'

const safeSource = (value: unknown) =>
  typeof value === 'string' && /^[a-z0-9_-]{1,40}$/i.test(value)
    ? value
    : 'unknown'

export const onRequestPost = async ({ env, request }: PagesContext) => {
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: 'invalid_origin' }, { status: 403 })
  }
  const session = await getServerSession(env, request)
  if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => ({})) as { source?: unknown }
  const result = await claimPromotion(env, session.user.id, safeSource(body.source))
  if (!result.ok) {
    return Response.json(
      { error: result.reason },
      { status: result.reason === 'promotion_closed' ? 409 : 410 },
    )
  }
  return Response.json(result)
}

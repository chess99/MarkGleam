import { getServerSession } from '../../worker/auth'
import type { PagesContext } from '../../worker/env'
import { readMembership } from '../../worker/membership'

export const onRequestGet = async ({ env, request }: PagesContext) => {
  const user = (await getServerSession(env, request))?.user
  const headers = { 'Cache-Control': 'private, no-store' }
  if (!user) return Response.json({ user: null, membership: null }, { headers })
  const order = await env.DB.prepare(
    `SELECT id,provider,locale,mode,amount_cents AS amount,currency,CASE WHEN status='pending' AND expires_at<=? AND (provider!='creem' OR checkout_id IS NULL) THEN 'expired' ELSE status END AS status,
      CASE WHEN provider='creem' AND checkout_id IS NOT NULL THEN NULL ELSE expires_at END AS expiresAt,created_at AS createdAt
    FROM purchase_order WHERE user_id=? AND product_id='pro-lifetime' ORDER BY created_at DESC,rowid DESC LIMIT 1`,
  )
    .bind(Date.now(), user.id)
    .first()
  return Response.json({ user, membership: await readMembership(env, user.id), order }, { headers })
}

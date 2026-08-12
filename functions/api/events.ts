import { getServerSession } from '../../worker/auth'
import type { PagesContext } from '../../worker/env'

const allowedEvents = new Set([
  'pricing_view',
  'claim_click',
  'auth_started',
  'auth_completed',
  'membership_claimed',
  'clean_export_enabled',
  'clean_export_completed',
])

const safeDimension = (value: unknown) =>
  typeof value === 'string' ? value.replace(/[^a-z0-9_-]/gi, '').slice(0, 50) : null

const allowedMetadata = new Set([
  'source',
  'provider',
  'requested_format',
  'delivered_format',
  'format',
  'scale',
  'parts',
  'clean_export',
])

const safeMetadata = (value: unknown) => {
  if (!value || typeof value !== 'object') return null
  const result: Record<string, string | number | boolean> = {}
  for (const [key, item] of Object.entries(value)) {
    if (!allowedMetadata.has(key)) continue
    if (typeof item === 'string') result[key] = item.slice(0, 50)
    if (typeof item === 'number' && Number.isFinite(item)) result[key] = item
    if (typeof item === 'boolean') result[key] = item
  }
  return Object.keys(result).length ? JSON.stringify(result) : null
}

export const onRequestPost = async ({ env, request }: PagesContext) => {
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: 'invalid_origin' }, { status: 403 })
  }
  if (Number(request.headers.get('content-length') || 0) > 4096) {
    return Response.json({ error: 'payload_too_large' }, { status: 413 })
  }
  const body = await request.json().catch(() => ({})) as Record<string, unknown>
  if (!allowedEvents.has(String(body.name))) {
    return Response.json({ error: 'unsupported_event' }, { status: 400 })
  }
  const session = await getServerSession(env, request).catch(() => null)
  const metadata = safeMetadata(body.metadata)
  await env.DB.prepare(
    `INSERT INTO product_event
      (id, user_id, anonymous_id, event_name, source, provider, metadata, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  )
    .bind(
      crypto.randomUUID(),
      session?.user.id || null,
      safeDimension(body.anonymousId),
      String(body.name),
      safeDimension(body.source),
      safeDimension(body.provider),
      metadata,
      Date.now(),
    )
    .run()
  return new Response(null, { status: 204 })
}

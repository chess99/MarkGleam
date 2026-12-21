import { getServerSession } from '../../../../worker/auth'
import type { PagesContext } from '../../../../worker/env'
import { channels, checkout, settle, verifyCheckout } from '../../../../worker/payments'
import { ensure, object } from '../../../../worker/tenon/http'

export async function onRequestPost({ env, request, params }: PagesContext) {
  try {
    const { provider, action } = params
    ensure(provider === 'stripe' || provider === 'alipay' || provider === 'wechat', 'channel', 404)
    ensure(channels(env)[provider], 'unavailable', 503)
    if (action === 'webhook') {
      await settle(env, request, provider)
      return provider === 'alipay' ? new Response('success') : new Response(null, { status: 204 })
    }
    ensure(action === 'session' || (action === 'verify' && provider === 'stripe'), 'action', 404)
    const origin = new URL(request.url).origin
    ensure(
      request.headers.get('origin') === origin &&
        (!env.BETTER_AUTH_URL || env.BETTER_AUTH_URL === origin) &&
        (origin.startsWith('https://') || env.PAYMENT_TEST_MODE === 'true'),
      'origin',
      403,
    )
    const user = (await getServerSession(env, request))?.user
    ensure(user, 'auth', 401)
    if (action === 'verify') {
      await verifyCheckout(env, user.id)
      return Response.json({ ok: true })
    }
    return Response.json(
      await checkout(env, request, user.id, provider, object(await request.json())),
    )
  } catch (error) {
    const status = Number((error as { status?: number }).status) || 502
    return Response.json({ error: 'payment_failed' }, { status })
  }
}

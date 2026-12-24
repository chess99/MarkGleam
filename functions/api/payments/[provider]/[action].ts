import { getServerSession } from '../../../../worker/auth'
import type { PagesContext } from '../../../../worker/env'
import { configuredHandlers, checkout, settle, verifyCheckout } from '../../../../worker/payments'
import { ensure, object } from '../../../../worker/tenon/http'

export async function onRequestPost({ env, request, params }: PagesContext) {
  const { provider, action } = params
  try {
    ensure(
      provider === 'creem' ||
        provider === 'stripe' ||
        provider === 'alipay' ||
        provider === 'wechat',
      'channel',
      404,
    )
    ensure(action !== 'session' || provider === 'creem', 'channel', 404)
    ensure(configuredHandlers(env)[provider], 'unavailable', 503)
    if (action === 'webhook') {
      await settle(env, request, provider)
      return provider === 'alipay' ? new Response('success') : new Response(null, { status: 204 })
    }
    ensure(action === 'session' || action === 'verify' || action === 'cancel', 'action', 404)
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
    const body = object(await request.json())
    if (action === 'verify' || action === 'cancel') {
      ensure(typeof body.orderId === 'string' && /^[a-f0-9]{32}$/.test(body.orderId), 'order', 400)
      return Response.json(
        await verifyCheckout(env, user.id, provider, body.orderId, action === 'cancel'),
      )
    }
    return Response.json(
      await checkout(
        env,
        request,
        user.id,
        provider,
        body,
        user.emailVerified ? user.email : undefined,
      ),
    )
  } catch (error) {
    const failure = error as { status?: number; upstreamStatus?: number }
    const status = Number(failure.status) || (error instanceof SyntaxError ? 400 : 502)
    const reason = error instanceof Error ? error.message : ''
    const code =
      /^(?:gateway|origin|auth|price|pending|order|session|mismatch|transaction|order_changed|close_failed|in_progress|mode|ip|size|locale|unavailable)$/.test(
        reason,
      )
        ? reason
        : /验签|签名|解密|回调时间/.test(reason)
          ? 'signature'
          : /密钥|importKey|DataError/.test(reason) ||
              (error instanceof DOMException && error.name === 'DataError')
            ? 'key_config'
            : error instanceof SyntaxError
              ? 'json'
              : status === 409
                ? 'conflict'
                : 'provider'
    const requestId = crypto.randomUUID()
    if (status >= 500 || action === 'webhook' || status === 409)
      console.error(
        JSON.stringify({
          event: 'payment_failed',
          requestId,
          status,
          code,
          upstreamStatus: failure.upstreamStatus,
          provider: ['creem', 'stripe', 'wechat', 'alipay'].includes(String(provider))
            ? provider
            : undefined,
          action: ['session', 'cancel', 'verify', 'webhook'].includes(String(action))
            ? action
            : undefined,
        }),
      )
    return Response.json({ error: 'payment_failed', requestId }, { status })
  }
}

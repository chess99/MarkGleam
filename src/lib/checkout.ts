import { amountLabel, offer, type Provider } from '../config/pricing'
import type { Locale } from '../types'
import { language, request, type AccessSnapshot } from './account'

type Session = { url?: string; qr?: string; status?: string }
type Order = NonNullable<AccessSnapshot['order']>

export const pendingOrder = (access: AccessSnapshot | null) =>
  access?.user && access.entitlement !== 'lifetime' && access.order?.status === 'pending'
    ? access.order
    : null

export function checkoutOptions(access: AccessSnapshot, locale: Locale) {
  const pending = pendingOrder(access)
  const current = offer(locale, access)
  const currency = pending?.paymentProvider ? pending.currency : current.currency
  const amount = pending ? (currency === 'CNY' ? pending.cnyPrice : pending.amount) : current.amount
  const methods: Provider[] = access.sandbox
    ? ['sandbox']
    : currency === 'CNY'
      ? ['alipay', 'wechat']
      : ['stripe']
  const channels =
    !amount ||
    !access.plan ||
    access.salesPaused ||
    access.entitlement === 'lifetime' ||
    pending?.paymentProcessing
      ? []
      : methods.filter(
          (key) =>
            access.checkouts.includes(key) &&
            (!pending?.paymentProvider || pending.paymentProvider === key),
        )
  return { currency, price: amountLabel(amount ?? current.amount, currency), channels }
}

export async function startCheckout(
  access: AccessSnapshot,
  provider: Provider,
  locale: Locale,
  key: string,
): Promise<Session & { orderId: string }> {
  const { plan, user } = access
  if (!user || !plan || !checkoutOptions(access, locale).channels.includes(provider)) {
    throw new Error('Checkout unavailable')
  }
  const pending = pendingOrder(access)
  const order =
    pending ??
    (
      await request<{ order: Order }>(
        'actions/billing.checkout',
        {
          planId: plan.id,
          expectedPrice: plan.price,
          expectedCnyPrice: plan.cnyPrice ?? 0,
          expectedCredits: plan.credits,
        },
        { key, locale },
      )
    ).order
  if (order.status !== 'pending' || order.planId !== plan.id) throw new Error('Order changed')
  const orderId = order.id
  if (provider === 'sandbox') {
    if (!access.sandbox) throw new Error('Sandbox unavailable')
    await request('actions/billing.pay', { orderId }, { key: 'pay-' + orderId, locale })
    return { orderId }
  }
  const mode =
    order.paymentMode ?? (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'h5' : 'pc')
  const result = await request<Session>(
    'payments/' + provider + '/session',
    {
      orderId,
      locale: language(locale),
      ...(provider !== 'stripe' && { mode, expectedAmount: order.cnyPrice }),
    },
    { locale },
  )
  if (result.url && new URL(result.url).protocol !== 'https:')
    throw new Error('Invalid checkout link')
  if (result.qr && !result.qr.startsWith('data:image/svg+xml;base64,'))
    throw new Error('Invalid QR code')
  if (!result.url && !result.qr && !result.status) throw new Error('Missing checkout result')
  return { ...result, orderId }
}

export function verifyCheckout(orderId: string) {
  return request<{ status: string }>('payments/status', { orderId })
}

export function cancelCheckout(orderId: string) {
  return request<{ status: string }>('payments/cancel', { orderId })
}

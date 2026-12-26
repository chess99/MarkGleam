import { offer } from '../config/pricing'
import type { Locale } from '../types'
import { language, request, type AccessSnapshot } from './account'

type Order = NonNullable<AccessSnapshot['order']>
export type Promotion = { code: string; listPrice: number; amount: number }

export const pendingOrder = (access: AccessSnapshot | null) =>
  access?.user && access.entitlement !== 'lifetime' && access.order?.status === 'pending'
    ? access.order
    : null

// 语言只控制文案和回跳。续付使用原订单快照，当前目录只对新购生效。
export function checkoutOptions(access: AccessSnapshot, promo?: Promotion) {
  const pending = pendingOrder(access)
  const channel = access.sandbox ? 'sandbox' : 'creem'
  const enabled =
    access.plan &&
    !access.salesPaused &&
    access.entitlement !== 'lifetime' &&
    !pending?.paymentProcessing &&
    access.checkouts.includes(channel) &&
    (!pending?.paymentProvider || pending.paymentProvider === channel)
  const applied = !pending && promo && promo.listPrice === access.plan?.price ? promo : undefined
  return {
    ...offer(pending?.amount ?? applied?.amount ?? access.plan?.price),
    channel: enabled ? channel : null,
    applied,
  }
}

export const quotePromotion = (planId: string, code: string) =>
  request<Promotion>('actions/billing.promoQuote', { planId, code })

export async function startCheckout(
  access: AccessSnapshot,
  locale: Locale,
  key: string,
  promo?: Promotion,
): Promise<{ url?: string; status?: string }> {
  const { plan, user } = access
  const { channel, applied, amount } = checkoutOptions(access, promo)
  if (!user || !plan || !channel || (promo && !applied)) throw new Error('Checkout unavailable')
  const order =
    pendingOrder(access) ??
    (
      await request<{ order: Order }>(
        'actions/billing.checkout',
        {
          planId: plan.id,
          expectedPrice: plan.price,
          expectedCredits: plan.credits,
          expectedCnyPrice: 0,
          ...(applied && {
            promoCode: applied.code,
            expectedPromoPrice: applied.amount,
            expectedPromoCnyPrice: 0,
          }),
        },
        { key, locale },
      )
    ).order
  if (
    order.status !== 'pending' ||
    order.planId !== plan.id ||
    order.paymentProcessing ||
    order.currency !== 'USD' ||
    order.amount !== amount ||
    (order.paymentProvider && order.paymentProvider !== channel)
  )
    throw new Error('Order changed')
  const orderId = order.id
  if (channel === 'sandbox') {
    await request('actions/billing.pay', { orderId }, { key: 'pay-' + orderId, locale })
    return { status: 'paid' }
  }
  const result = await request<{ url?: string; status?: string }>(
    'payments/creem/session',
    { orderId, locale: language(locale) },
    { locale },
  )
  if (result.url) {
    const url = new URL(result.url)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !(url.hostname === 'creem.io' || url.hostname.endsWith('.creem.io'))
    )
      throw new Error('Invalid checkout link')
  } else if (!result.status) throw new Error('Missing checkout result')
  return result
}

export const verifyCheckout = (orderId: string) =>
  request<{ status: string }>('payments/status', { orderId })
export const cancelCheckout = (orderId: string) =>
  request<{ status: string }>('payments/cancel', { orderId })

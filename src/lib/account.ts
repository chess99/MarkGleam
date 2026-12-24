import type { Locale } from '../types'
import { trackEvent } from './analytics'

export type AuthProvider = 'google' | 'github'
type Channel = 'creem' | 'sandbox'
export interface Membership {
  plan: 'free' | 'pro'
  expiresAt: number | null
}
export interface AccountUser {
  id: string
  name: string
  email: string
  avatarId?: string
}
interface Order {
  id: string
  status: 'paid' | 'pending' | 'refunded' | 'canceled'
  amount: number
  currency: 'USD'
  paymentProvider?: 'creem'
  paymentProcessing?: boolean
  createdAt: number
}
interface Plan {
  id: string
  price: number
  credits: number
}
interface Access {
  user: AccountUser | null
  operator: boolean
  oauth: AuthProvider[]
  emailOtp: boolean
  checkout: Channel | null
  plan: Plan | null
  order: Order | null
  membership: { status: 'active' | 'expired'; planId: string; expiresAt: number } | null
  site: { notice?: { en: string; zh: string } }
}

export interface AccountSnapshot {
  user: AccountUser | null
  operator: boolean
  membership: Membership | null
  order: Order | null
  plan: Plan | null
  checkout: Channel | null
  notice?: Access['site']['notice']
  authProviders: Record<AuthProvider | 'email', boolean>
}

export class RequestError extends Error {
  constructor(readonly status: number) {
    super('Request failed: ' + status)
  }
}

export async function api<T>(path: string, data?: object): Promise<T> {
  const response = await fetch('/api/' + path, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(35000),
    headers: {
      'X-Tenon-Language': /^\/(en|ja)\//.test(location.pathname) ? 'en' : 'zh',
      ...(data && { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }),
    },
    ...(data && { method: 'POST', body: JSON.stringify(data) }),
  })
  if (!response.ok) throw new RequestError(response.status)
  return response.json()
}

export async function fetchAccount(): Promise<AccountSnapshot> {
  const state = await api<Access>('access')
  const purchased = state.order?.status === 'paid'
  const active = state.membership?.status === 'active' && state.membership.expiresAt > Date.now()
  return {
    user: state.user,
    operator: state.operator,
    plan: state.plan,
    checkout: state.checkout,
    notice: state.site?.notice,
    order: state.order,
    membership: state.user
      ? {
          plan: purchased || active ? 'pro' : 'free',
          expiresAt: !purchased && active ? state.membership!.expiresAt : null,
        }
      : null,
    authProviders: {
      google: state.oauth.includes('google'),
      github: state.oauth.includes('github'),
      email: state.emailOtp,
    },
  }
}

export const checkOrder = (order: Order, cancel = false) =>
  api<{ status: string }>(cancel ? 'payments/cancel' : 'payments/status', { orderId: order.id })

export type Promotion = { code: string; listPrice: number; amount: number }
export async function startCheckout(
  locale: Locale,
  channel: Channel,
  plan: Plan | null,
  pending?: Order,
  promo?: Promotion,
) {
  // 旧订单继续使用创建时的价格，首次购买必须核对页面展示的报价。
  let orderId = pending?.id
  if (!orderId) {
    if (!plan || (promo && promo.listPrice !== plan.price)) throw new RequestError(409)
    const result = await api<{ orderId: string }>('actions/billing.checkout', {
      planId: plan.id,
      expectedPrice: plan.price,
      expectedCredits: plan.credits,
      expectedCnyPrice: 0,
      ...(promo && {
        promoCode: promo.code,
        expectedPromoPrice: promo.amount,
        expectedPromoCnyPrice: 0,
      }),
    })
    orderId = result.orderId
  }
  if (channel === 'sandbox') {
    await api('actions/billing.pay', { orderId })
    return
  }
  const result = await api<{ url?: string }>('payments/creem/session', {
    orderId,
    locale: locale === 'zh-CN' ? 'zh' : locale,
  })
  if (result.url) location.assign(result.url)
}

export const startSocialSignIn = (provider: AuthProvider) => {
  trackEvent('auth_started', { provider })
  const params = new URLSearchParams({ callbackUrl: location.pathname })
  location.assign('/api/auth/oauth/' + provider + '?' + params)
}
export const signOut = () => api('auth/logout', {})
export const deleteAccount = (email: string) =>
  api('auth/delete', { email: email.trim().toLowerCase() })

export const formatMembershipDate = (timestamp: number, locale: Locale) =>
  new Intl.DateTimeFormat(locale === 'zh-CN' ? 'zh-CN' : locale === 'ja' ? 'ja-JP' : 'en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(timestamp)

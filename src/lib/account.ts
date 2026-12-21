import { emailOTPClient } from 'better-auth/client/plugins'
import { offer, type Provider } from '../config/pricing'
import { createAuthClient } from 'better-auth/react'
import type { Locale } from '../types'
import { trackEvent } from './analytics'

export type AuthProvider = 'google' | 'github'

export interface Membership {
  plan: 'free' | 'pro'
  grantType: string | null
  campaignId: string | null
  source: string | null
  startsAt: number | null
  expiresAt: number | null
}

export interface AccountUser {
  id: string
  name: string
  email: string
  image?: string | null
}

export interface AccountSnapshot {
  order?: {
    id: string
    status: string
    amount: number
    currency: string
    provider: Provider
    expiresAt: number
    createdAt: number
  } | null
  user: AccountUser | null
  membership: Membership | null
}

export interface ProductConfig {
  payments: Record<Provider, boolean>
  authProviders: Record<AuthProvider | 'email', boolean>
}

export const authClient = createAuthClient({
  baseURL: window.location.origin,
  plugins: [emailOTPClient()],
})

const jsonFetch = async <Value>(input: RequestInfo, init?: RequestInit) => {
  const response = await fetch(input, {
    credentials: 'include',
    signal: AbortSignal.timeout(20000),
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!response.ok) throw new Error(`Request failed: ${response.status}`)
  return response.json() as Promise<Value>
}

export const fetchAccount = () => jsonFetch<AccountSnapshot>('/api/me')
export const fetchProductConfig = () => jsonFetch<ProductConfig>('/api/config')

export const verifyCheckout = () =>
  jsonFetch('/api/payments/stripe/verify', { method: 'POST', body: '{}' })

export const startCheckout = (provider: Provider, locale: Locale) => {
  const { amount, currency } = offer(locale)
  const mode = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'h5' : 'pc'
  return jsonFetch<{ orderId: string; url?: string; qr?: string }>(
    `/api/payments/${provider}/session`,
    {
      method: 'POST',
      body: JSON.stringify({ amount, currency, locale, mode }),
    },
  )
}

export const startSocialSignIn = async (provider: AuthProvider) => {
  trackEvent('auth_started', { provider })
  const { error } = await authClient.signIn.social({
    provider,
    callbackURL: window.location.href,
    errorCallbackURL: window.location.origin + window.location.pathname + '?authError=1',
  })
  if (error) throw error
}
export const signOut = async () => {
  const { error } = await authClient.signOut()
  if (error) throw error
}
export const deleteAccount = async () => {
  const { error } = await authClient.deleteUser()
  if (error) throw error
}

export const formatMembershipDate = (timestamp: number, locale: Locale) =>
  new Intl.DateTimeFormat(locale === 'zh-CN' ? 'zh-CN' : locale === 'ja' ? 'ja-JP' : 'en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(timestamp)

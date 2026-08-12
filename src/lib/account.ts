import { createAuthClient } from 'better-auth/react'
import type { Locale } from '../types'
import { trackEvent } from './analytics'

export type AuthProvider = 'google' | 'github'
export type ClaimSource = 'pricing' | 'export' | 'settings'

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
  user: AccountUser | null
  membership: Membership | null
}

export interface ProductConfig {
  promotion: { enabled: boolean; durationDays: number }
  prices: {
    annual: { amountCents: number; currency: string }
    lifetime: { amountCents: number; currency: string }
  }
  authProviders: Record<AuthProvider, boolean>
}

export const authClient = createAuthClient({ baseURL: window.location.origin })

const jsonFetch = async <Value>(input: RequestInfo, init?: RequestInit) => {
  const response = await fetch(input, {
    credentials: 'include',
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!response.ok) throw new Error(`Request failed: ${response.status}`)
  return response.json() as Promise<Value>
}

export const fetchAccount = () => jsonFetch<AccountSnapshot>('/api/me')
export const fetchProductConfig = () => jsonFetch<ProductConfig>('/api/config')

export const claimMembership = (source: ClaimSource) =>
  jsonFetch<{ ok: true; membership: Membership }>('/api/membership/claim', {
    method: 'POST',
    body: JSON.stringify({ source }),
  })

const returnTarget = (source: ClaimSource | null) => {
  const url = new URL(window.location.href)
  if (source) url.searchParams.set('claim', source)
  return url.toString()
}

export const startSocialSignIn = async (
  provider: AuthProvider,
  source: ClaimSource | null,
) => {
  trackEvent('auth_started', { provider, source: source || 'account' })
  await authClient.signIn.social({
    provider,
    callbackURL: returnTarget(source),
  })
}

export const signOut = () => authClient.signOut()
export const deleteAccount = () => authClient.deleteUser()

export const formatMembershipDate = (timestamp: number, locale: Locale) =>
  new Intl.DateTimeFormat(
    locale === 'zh-CN' ? 'zh-CN' : locale === 'ja' ? 'ja-JP' : 'en-US',
    { year: 'numeric', month: 'long', day: 'numeric' },
  ).format(timestamp)

export const formatPromotionDuration = (days: number, locale: Locale) => {
  if (days === 365) {
    return locale === 'zh-CN' ? '1 年' : locale === 'ja' ? '1 年間' : '1 year'
  }
  return locale === 'zh-CN'
    ? `${days} 天`
    : locale === 'ja'
      ? `${days} 日間`
      : `${days} days`
}

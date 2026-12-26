import type { AccessSnapshot } from '../../saas/src/modules/billing/contracts/access'
import type { Locale } from '../types'
import { trackEvent } from './analytics'

export type { AccessSnapshot }
export type AuthProvider = 'google' | 'github'
export const language = (locale: Locale) => (locale === 'zh-CN' ? 'zh' : locale)
export const accountPath = (locale: Locale, path: string) =>
  (locale === 'zh-CN' ? '/zh' : '') + path

export class RequestError extends Error {
  readonly status: number
  readonly retryAfter: number
  readonly code?: string

  constructor(status: number, details?: { retryAfter?: number; errorCode?: string }) {
    super('Request failed (' + status + ')')
    this.status = status
    this.retryAfter = details?.retryAfter ?? 0
    this.code = details?.errorCode
  }
}

export async function request<T>(
  path: string,
  body?: object,
  options: { key?: string; locale?: Locale; signal?: AbortSignal } = {},
): Promise<T> {
  const timeout = AbortSignal.timeout(20_000)
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(options.key && { 'Idempotency-Key': options.key }),
      ...(options.locale && { 'X-Tenon-Language': language(options.locale) }),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new RequestError(response.status, await response.json().catch(() => null))
  return response.json()
}

export const fetchAccount = (signal: AbortSignal) =>
  request<AccessSnapshot>('access', undefined, { signal })

export const sendCode = (email: string, locale: Locale) =>
  request<{ previewCode?: string; retryAfter?: number }>('auth/otp/send', { email }, { locale })

export const signIn = (email: string, otp: string, locale: Locale, invite?: string) =>
  request<{ user: { id: string } }>(
    'auth/otp/verify',
    { email, otp, ...(invite && { invite }) },
    { locale },
  )

// 此标记只用来在跳回后复查会话，不保存邀请码、邮箱或任何登录凭据。
const pendingSignIn = 'markgleam-social-start'
export type SignInIssue =
  | 'invitation_required'
  | 'email_unverified'
  | 'cancelled'
  | 'oauth'
  | 'session'

export function socialReturn(): SignInIssue | undefined {
  const reason = new URLSearchParams(location.search).get('authError')
  if (reason === 'invitation_required' || reason === 'email_unverified' || reason === 'cancelled')
    return reason
  if (reason !== null) return 'oauth'
  try {
    const age = Date.now() - Number(sessionStorage.getItem(pendingSignIn))
    if (age >= 0 && age < 10 * 60_000) return 'session'
  } catch {
    /* 浏览器可能禁用标签页存储。 */
  }
}

export function clearSocialReturn() {
  try {
    sessionStorage.removeItem(pendingSignIn)
  } catch {
    /* 仍可通过服务端会话登录。 */
  }
  const url = new URL(location.href)
  if (url.searchParams.has('authError')) {
    url.searchParams.delete('authError')
    history.replaceState(history.state, '', url)
  }
}

export async function startSocialSignIn(
  provider: AuthProvider,
  locale: Locale,
  invite?: string,
  signal?: AbortSignal,
) {
  if (invite) {
    const result = await request<{ ok: boolean }>('auth/invitation', { invite }, { locale, signal })
    if (!result.ok) throw new RequestError(403)
  }
  if (signal?.aborted) return
  try {
    sessionStorage.setItem(pendingSignIn, String(Date.now()))
  } catch {
    /* 只影响回跳提示。 */
  }
  trackEvent('auth_started', { provider })
  const callbackUrl = location.pathname
  const query = new URLSearchParams({ lang: language(locale), callbackUrl })
  location.assign('/api/auth/oauth/' + provider + '?' + query)
}

export const signOut = () => request('auth/logout', {})
export const deleteAccount = (email: string) => request('auth/delete', { email })

export const formatMembershipDate = (timestamp: number, locale: Locale) =>
  new Intl.DateTimeFormat(locale === 'zh-CN' ? 'zh-CN' : locale === 'ja' ? 'ja-JP' : 'en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(timestamp)

// Adapted for MarkGleam. See saas/NOTICE.
import { product, publicPath } from './product.ts'
import { localized, unprefixed } from './locale.ts'

// 返回路径不含语言前缀。只保留目标页面会读取的定位参数，不转发令牌、邀请或任意 URL。
const anchors: Record<string, string[]> = {
  '/settings/tickets': ['ticket'],
  '/settings/payments': ['checkout', 'order'],
}

export function authReturn(raw: string | null | undefined): string | undefined {
  if (!raw || raw.length > 1024 || !raw.startsWith('/') || /[\\\u0000-\u001f\u007f]/.test(raw)) return
  const path = unprefixed(raw.split(/[?#]/, 1)[0]).replace(/\/$/, '') || '/'
  if (raw.startsWith('//') || raw.startsWith('/zh//') || path.includes('//') ||
      !/^\/[a-zA-Z0-9_/-]*$/.test(path) ||
      /^\/(?:zh|api|assets|_|sign-in|sign-up|forgot-password|reset-password|verify-email)(?:\/|$)/i.test(path) || path.startsWith('/_')) return
  const params = new URL(raw, 'https://local.invalid').searchParams
  const kept = new URLSearchParams()
  for (const key of anchors[path] ?? []) {
    const value = params.get(key)
    if (value && /^[a-zA-Z0-9_-]{1,128}$/.test(value)) kept.set(key, value)
  }
  return path + (kept.size ? '?' + kept : '')
}

export function authSearch(path: string, search = '') {
  const params = new URLSearchParams(search)
  const target = ['/sign-in', '/sign-up', '/forgot-password'].includes(path)
    ? authReturn(params.get('callbackUrl') ?? params.get('redirect'))
    : authReturn(path + search)
  return target && target !== '/' ? { callbackUrl: target } : {}
}

// 独立前台保留配置的语言前缀和尾斜线。只返回经过校验的本站路径，不拼接用户提供的参数。
export function appReturn(target: string | undefined, lang: string) {
  const app = product.externalApp
  if (!app) return
  const index = lang === 'zh' ? 0 : lang === 'ja' ? 2 : 1
  if (target && ['/docs', '/help', '/api-explorer', '/changelog'].includes(target)) return
  const pages = !target || target === '/' ? app.home : target === '/pricing' ? app.pricing : undefined
  // MarkGleam 工具页使用独立的路径和尾斜线，认证后应保留当前编辑工具。
  const path = pages ? pages[index] ?? pages[1] : target && target + '/'
  return publicPath(path) ? path : undefined
}

// 回跳只携带本站定义的原因，不透传第三方响应、邮箱或邀请码。
export type OAuthIssue = 'invitation_required' | 'email_unverified' | 'cancelled' | 'oauth'

export function loginFailure(zh: boolean, target?: string, error: OAuthIssue = 'oauth') {
  const params = new URLSearchParams({ error })
  if (target && target !== '/') params.set('callbackUrl', target)
  return localized(error === 'invitation_required' ? '/sign-up' : '/sign-in', zh) + '?' + params
}

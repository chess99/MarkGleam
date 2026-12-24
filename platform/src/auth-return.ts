import { localized, unprefixed } from './locale.ts'

// 返回路径不含语言前缀。只保留目标页面会读取的定位参数，不转发令牌、邀请或任意 URL。
const anchors: Record<string, string[]> = {
  '/billing': ['checkout', 'order'],
  '/support': ['ticket'],
  '/admin': ['section'],
}

export function authReturn(raw: string | null | undefined): string | undefined {
  if (!raw || raw.length > 1024 || !raw.startsWith('/') || /[\\\u0000-\u001f\u007f]/.test(raw)) return
  const path = unprefixed(raw.split(/[?#]/, 1)[0]).replace(/\/$/, '') || '/'
  if (raw.startsWith('//') || raw.startsWith('/zh//') || path.includes('//') ||
      !/^\/[a-zA-Z0-9_/-]*$/.test(path) ||
      /^\/(?:zh|api|assets|_|login|register|forgot|reset|verify)(?:\/|$)/i.test(path) || path.startsWith('/_')) return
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
  const target = ['/login', '/register'].includes(path)
    ? authReturn(params.get('callbackUrl') ?? params.get('redirect'))
    : authReturn(path + search)
  return target && target !== '/' ? { callbackUrl: target } : {}
}

export function loginFailure(zh: boolean, target?: string) {
  const params = new URLSearchParams({ error: 'oauth' })
  if (target && target !== '/') params.set('callbackUrl', target)
  return localized('/login', zh) + '?' + params
}

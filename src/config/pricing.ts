import product from '../../saas/src/product.json'
import type { Locale } from '../types'

const { lifetime, externalApp } = product
const languageIndex = (locale: Locale) => (locale === 'zh-CN' ? 0 : locale === 'ja' ? 2 : 1)
export const pagePath = (page: { path: string; enPath: string; jaPath: string }, locale: Locale) =>
  [page.path, page.enPath, page.jaPath][languageIndex(locale)]
export const homePath = (locale: Locale) => externalApp.home[languageIndex(locale)]
export const pricingPath = (locale: Locale) => externalApp.pricing[languageIndex(locale)]
export function pricingLocaleFor(pathname: string): Locale | undefined {
  const path = pathname.replace(/\/+$/, '') + '/'
  return (['zh-CN', 'en', 'ja'] as const).find((locale) => pricingPath(locale) === path)
}
const returnPathKey = 'markgleam-return-to'
export function safeReturnPath(path?: string | null): string | undefined {
  if (!path || path.length > 200) return undefined
  if (!/^\/(?!\/)[^\s#?]*$/.test(path)) return undefined
  if (pricingLocaleFor(path)) return undefined
  return path
}
export function pricingUrlWithReturn(locale: Locale, currentPath?: string) {
  const base = pricingPath(locale)
  const safe = safeReturnPath(currentPath)
  if (!safe || safe === homePath(locale)) return base
  return `${base}?returnTo=${encodeURIComponent(safe)}`
}
export function saveReturnPath(search: string) {
  const safe = safeReturnPath(new URLSearchParams(search).get('returnTo'))
  if (!safe) return
  try {
    sessionStorage.setItem(returnPathKey, safe)
  } catch {
    // 浏览器禁用标签页存储时回退到默认编辑器首页。
  }
}
export function readReturnPath(locale: Locale) {
  try {
    const safe = safeReturnPath(sessionStorage.getItem(returnPathKey))
    if (safe) return safe
  } catch {
    // 浏览器禁用标签页存储时回退到默认编辑器首页。
  }
  return homePath(locale)
}
export function clearReturnPath() {
  try {
    sessionStorage.removeItem(returnPathKey)
  } catch {
    // 忽略受限存储错误。
  }
}
export const amountLabel = (amount: number) =>
  '$' + (amount / 100).toFixed(amount % 100 === 0 ? 0 : 2)
export function offer(amount = lifetime.price) {
  return {
    currency: 'USD',
    amount,
    price: amountLabel(amount),
    regular: lifetime.regular > amount ? amountLabel(lifetime.regular) : null,
  }
}

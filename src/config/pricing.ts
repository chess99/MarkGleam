import product from '../../saas/src/product.json'
import { resolveToolPage } from '../data/toolPages'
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
  if (!path || path.length > 200 || /[?#]/.test(path)) return undefined
  // 只返回工具目录中的规范路径，原始查询值不能直接用作链接。
  return resolveToolPage(path)?.canonicalPath
}
// 批量编辑的文件只在当前标签页内存中。另开结账页以保留文件队列。
export const isBatchEditor = (path: string) =>
  resolveToolPage(path)?.page.id === 'batch-markdown-to-image'

export function pricingUrlWithReturn(locale: Locale, currentPath?: string) {
  const base = pricingPath(locale)
  const safe = safeReturnPath(currentPath)
  if (!safe || safe === homePath(locale)) return base
  return `${base}?returnTo=${encodeURIComponent(safe)}`
}
export function saveReturnPath(search: string) {
  const requested = new URLSearchParams(search).get('returnTo')
  if (requested === null) return
  const safe = safeReturnPath(requested)
  if (!safe) return clearReturnPath()
  try {
    sessionStorage.setItem(returnPathKey, safe)
  } catch {
    // 浏览器禁用标签页存储时回退到默认编辑器首页。
  }
}
export function readReturnPath(locale: Locale) {
  const requested = new URLSearchParams(location.search).get('returnTo')
  if (requested !== null) return safeReturnPath(requested) ?? homePath(locale)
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

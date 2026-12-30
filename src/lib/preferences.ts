import type { Appearance, Locale } from '../types'

export function rememberLocale(locale: Locale) {
  try {
    localStorage.setItem('markgleam-locale', locale)
  } catch {
    // 受限环境仍可使用语言专属网址。
  }
}

export function rememberAppearance(appearance: Appearance) {
  document.documentElement.dataset.appearance = appearance
  try {
    localStorage.setItem('markgleam-appearance', appearance)
  } catch {
    // 受限环境只在当前页面生效。
  }
}

// 定价页退出时只记录一次性的显示偏好，避免从另一个标签页覆盖编辑器草稿。
const hidePreviewKey = 'markgleam-hide-preview-on-return'

export function deferPreviewChange(suppressed: boolean) {
  try {
    if (suppressed) localStorage.setItem(hidePreviewKey, '1')
    else localStorage.removeItem(hidePreviewKey)
  } catch {
    // 账号状态仍然由服务端核验。
  }
}

export function takePreviewSuppression() {
  try {
    if (localStorage.getItem(hidePreviewKey) !== '1') return false
    localStorage.removeItem(hidePreviewKey)
    return true
  } catch {
    return false
  }
}

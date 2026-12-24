// Unprefixed pages are English. Locale is part of the URL, never a global or a cookie.
export function isChinese(path: string) { return path === '/zh' || path.startsWith('/zh/') }
export function unprefixed(path: string) { return isChinese(path) ? path.slice(3) || '/' : path }
export function localized(path: string, zh: boolean) { return zh ? '/zh' + (path || '/') : path || '/' }

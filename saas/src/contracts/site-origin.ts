/** Only explicit trusted origins; a malformed or conflicting second setting never masks the first. */
export function configuredOrigin(env: { APP_URL?:string; BETTER_AUTH_URL?:string }) {
  const values = [env.BETTER_AUTH_URL, env.APP_URL].filter((v): v is string => v !== undefined)
  let base: string | undefined
  for (const value of values) {
    if (!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(value) || !URL.canParse(value)) return
    const url = new URL(value)
    if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return
    if (base && base !== url.origin) return
    base = url.origin
  }
  return base
}

// 浏览器不按端口隔离 Cookie。只对显式端口的回环地址加前缀，部署域名仍使用原名称。
export function siteCookieName(url: URL, name: string) {
  if (!url.port || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return name
  const prefix = 'tenon-' + url.port + '-'
  return name.startsWith('__Secure-') ? '__Secure-' + prefix + name.slice(9) : prefix + name
}

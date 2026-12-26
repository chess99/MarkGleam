/** Never route a stored credential to an address supplied in a test request. */
export function botEndpoint(channel: 'lark' | 'feishu', value: unknown): value is string {
  if (typeof value !== 'string') return false
  const host = channel === 'lark' ? 'open.larksuite.com' : 'open.feishu.cn'
  const prefix = 'https://' + host + '/open-apis/bot/v2/hook/'
  return value.startsWith(prefix) && /^[A-Za-z0-9_-]{1,160}$/.test(value.slice(prefix.length))
}

export function secureURL(raw?: string, rootOnly=false) {
  if (!raw || !URL.canParse(raw)) return false
  const u = new URL(raw)
  return u.protocol==='https:' && !u.username && !u.password && !u.hash &&
    (!rootOnly || (u.pathname==='/' && !u.search))
}

import { HttpError } from '../../../platform/storage.ts'
import { api, identifier, request, requireInput, requireResult, row, type Row } from './client.ts'

type Resource = { id: string; name: string }
const bucketName = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value)
const domain = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= 253 &&
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(value)
// Accounts 和 Zones 使用页码，R2 使用游标。分页异常时不返回不完整的授权选项。
async function resources(token: string, accountId?: string): Promise<Resource[]> {
  const items = new Map<string, Resource>()
  const path = accountId ? '/zones?account.id=' + accountId + '&status=active&' : '/accounts?'
  for (let page = 1; page <= 50; page++) {
    const { result, result_info: info } = await api(token, path + 'per_page=50&page=' + page)
    requireResult(Array.isArray(result))
    for (const item of result) {
      requireResult(
        row(item) &&
          identifier(item.id) &&
          typeof item.name === 'string' &&
          item.name.trim() &&
          item.name.length <= 253 &&
          !/[\u0000-\u001f\u007f]/.test(item.name),
      )
      if (accountId) {
        requireResult(row(item.account) && item.account.id === accountId && domain(item.name))
        if (item.status !== 'active') continue
      }
      items.set(item.id, { id: item.id, name: item.name })
    }
    if (!row(info) || info.total_pages == null) return [...items.values()]
    requireResult(
      Number.isSafeInteger(info.total_pages) &&
        Number(info.total_pages) >= 0 &&
        (info.page == null || info.page === page),
    )
    if (Number(info.total_pages) <= page) return [...items.values()]
  }
  throw new HttpError(502, 'Cloudflare 资源列表过长，请缩小授权范围')
}

export function listCloudflareAccounts(token: string) {
  return resources(token)
}

export async function listCloudflareZones(token: string, accountId: string) {
  requireInput(identifier(accountId))
  return resources(token, accountId)
}

export async function listCloudflareSenders(token: string, zoneId: string): Promise<string[]> {
  requireInput(identifier(zoneId))
  const { result } = await api(token, '/zones/' + zoneId + '/email/sending/subdomains')
  requireResult(Array.isArray(result))
  const senders = new Set<string>()
  for (const item of result) {
    requireResult(row(item) && typeof item.enabled === 'boolean' && typeof item.name === 'string')
    // 通配行只授予域名模式，不能直接作为发信地址。
    if (item.enabled && !item.name.startsWith('*.')) {
      requireResult(domain(item.name))
      senders.add(item.name.toLowerCase())
    }
  }
  return [...senders].sort()
}

function bucketsPath(accountId: string, bucket?: string) {
  requireInput(identifier(accountId) && (bucket === undefined || bucketName(bucket)))
  return '/accounts/' + accountId + '/r2/buckets' + (bucket ? '/' + bucket : '')
}

export async function listCloudflareBuckets(token: string, accountId: string): Promise<string[]> {
  const path = bucketsPath(accountId)
  const names = new Set<string>(),
    cursors = new Set<string>()
  let query = '?per_page=100'
  for (let page = 1; page <= 50; page++) {
    const { result, result_info: info } = await api(token, path + query)
    requireResult(row(result) && Array.isArray(result.buckets))
    for (const item of result.buckets) {
      requireResult(row(item) && bucketName(item.name))
      if (!item.jurisdiction || item.jurisdiction === 'default') names.add(item.name)
    }
    const next = row(info) ? info.cursor : undefined
    if (next == null || next === '') return [...names].sort()
    requireResult(typeof next === 'string' && next.length <= 4096 && !cursors.has(next))
    cursors.add(next)
    query = '?per_page=100&cursor=' + encodeURIComponent(next)
  }
  throw new HttpError(502, 'Cloudflare 资源列表过长，请缩小授权范围')
}

export async function createCloudflareBucket(token: string, accountId: string, bucket: string): Promise<void> {
  requireInput(bucketName(bucket))
  const { result } = await api(token, bucketsPath(accountId), { name: bucket })
  requireResult(row(result) && result.name === bucket && (!result.jurisdiction || result.jurisdiction === 'default'))
}

export async function cloudflareBucketDomains(token: string, accountId: string, bucket: string): Promise<string[]> {
  const path = bucketsPath(accountId, bucket) + '/domains/'
  const [{ result: managed }, { result: custom }] = await Promise.all([
    api(token, path + 'managed'),
    api(token, path + 'custom'),
  ])
  requireResult(row(managed) && row(custom) && Array.isArray(custom.domains))
  const names = new Set<string>()
  for (const entry of [managed, ...custom.domains]) {
    // 域名已启用即视作有公开入口，包括证书尚在签发的自定义域。
    requireResult(row(entry) && typeof entry.enabled === 'boolean')
    if (entry.enabled) {
      requireResult(domain(entry.domain))
      names.add(entry.domain.toLowerCase())
    }
  }
  return [...names].sort()
}

export async function cloudflareR2Request(
  token: string,
  accountId: string,
  bucket: string,
  key: string,
  method: 'PUT' | 'GET' | 'DELETE',
  bytes?: Uint8Array<ArrayBuffer>,
  mime = 'application/octet-stream',
): Promise<Response> {
  requireInput(
    ['GET', 'PUT', 'DELETE'].includes(method) &&
      bucketName(bucket) &&
      typeof key === 'string' &&
      new TextEncoder().encode(key).byteLength <= 1024 &&
      !/[\\\u0000-\u001f\u007f]/.test(key) &&
      key.split('/').every((s) => s && s !== '.' && s !== '..'),
  )
  const headers = new Headers()
  if (method === 'PUT') {
    requireInput(
      bytes instanceof Uint8Array &&
        bytes.byteLength <= 300 * 1024 * 1024 &&
        typeof mime === 'string' &&
        /^[\x20-\x7e]{1,160}$/.test(mime),
    )
    headers.set('Content-Type', mime)
  } else requireInput(bytes === undefined)
  if (method === 'GET') headers.set('Accept', 'application/octet-stream')
  const path = bucketsPath(accountId, bucket) + '/objects/' + encodeURIComponent(key)
  const response = await request(token, path, { method, headers, body: bytes })
  // 对象读取保留流，调用方限制大小。错误正文可能含有私有对象信息，不能透传。
  if (!response.ok) {
    await response.body?.cancel()
    return new Response(null, { status: response.status })
  }
  if (method === 'GET' || response.status === 204) return response
  const receipt: unknown = await response.json().catch(() => null)
  requireResult(
    row(receipt) &&
      receipt.success === true &&
      row(receipt.result) &&
      (receipt.result.key == null || receipt.result.key === key),
  )
  return new Response(null, { status: response.status })
}

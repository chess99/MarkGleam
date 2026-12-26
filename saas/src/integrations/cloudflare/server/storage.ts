import { AwsClient } from 'aws4fetch'
import { check, type Settings } from '../../../platform/model.ts'
import { uid, imageLimit, imageMime, type ObjectStore } from '../../../platform/media-files.ts'
import { cloudflareBucketDomains, cloudflareR2Request } from './resources.ts'

export type Bucket = {
  accountId: string
  bucket: string
  prefix: string
  publicUrl?: string
  siteFiles: boolean
  s3?: { endpoint: string; accessKey: string; secretKey: string }
}

export function bucketName(value: unknown): string {
  check(typeof value === 'string' && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value), 'R2 存储桶名称无效')
  return value
}
export function uploadPath(value: unknown) {
  const name = value === undefined || value === '' ? 'uploads' : value
  check(
    typeof name === 'string' && name.length <= 128 && /^[\w-]+(?:\/[\w-]+)*$/.test(name),
    '请使用由字母、数字、短横线或下划线组成的目录',
  )
  return name
}
export function bucketOrigin(value: unknown) {
  if (!value) return undefined
  check(
    typeof value === 'string' &&
      /^(?:https:\/\/)?(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}\/?$/i.test(value) &&
      !/\.(?:localhost|local|internal|lan)\/?$/i.test(value),
    '请填写公开 HTTPS 域名',
  )
  return new URL(value.includes('://') ? value : 'https://' + value).origin
}
export function s3Bucket(value: Record<string, unknown>): Bucket {
  const { endpoint, access_key: accessKey, secret_key: secretKey } = value
  const match =
    typeof endpoint === 'string' &&
    /^https:\/\/([a-f0-9]{32})(?:\.(?:eu|fedramp|us))?\.r2\.cloudflarestorage\.com\/?$/.exec(endpoint)
  check(
    match &&
      typeof accessKey === 'string' &&
      /^[a-zA-Z0-9_-]{8,128}$/.test(accessKey) &&
      typeof secretKey === 'string' &&
      /^[!-~]{16,512}$/.test(secretKey),
    '请检查 R2 端点与访问密钥',
  )
  return {
    accountId: match[1],
    bucket: bucketName(value.bucket_name),
    prefix: uploadPath(value.upload_path),
    publicUrl: bucketOrigin(value.domain),
    siteFiles: false,
    s3: { endpoint: new URL(String(endpoint)).origin, accessKey, secretKey },
  }
}

export function storage(bucket: Bucket, token: () => Promise<string>) {
  const { accountId, prefix, s3 } = bucket
  const client =
    s3 &&
    new AwsClient({
      service: 's3',
      region: 'auto',
      accessKeyId: s3.accessKey,
      secretAccessKey: s3.secretKey,
      retries: 0,
    })
  async function request(
    path: string,
    method: 'GET' | 'PUT' | 'DELETE',
    bytes?: Uint8Array<ArrayBuffer>,
    mime?: string,
  ) {
    const key = prefix + '/' + path
    if (!s3 || !client) return cloudflareR2Request(await token(), accountId, bucket.bucket, key, method, bytes, mime)
    const signed = await client.sign(s3.endpoint + '/' + bucket.bucket + '/' + key, {
      method,
      body: bytes,
      headers: mime ? { 'content-type': mime, 'if-none-match': '*' } : {},
    })
    return fetch(signed, { redirect: 'error', signal: AbortSignal.timeout(25000) })
  }
  async function put(path: string, bytes: Uint8Array<ArrayBuffer>, mime: string) {
    const response = await request(path, 'PUT', bytes, mime)
    await response.body?.cancel()
    check(response.ok, 'R2 写入失败，请检查存储桶和权限', 502)
  }
  function area(scope: string): ObjectStore {
    function path(id: string) {
      check(uid.test(id), '文件编号无效')
      return 'site/' + scope + '/' + id
    }
    return {
      async put(id, bytes) {
        // 只有直连并已确认关闭公开访问的桶才接收受限文件，每次写入前重新检查。
        check(
          !s3 &&
            !bucket.publicUrl &&
            !(await cloudflareBucketDomains(await token(), accountId, bucket.bucket)).length,
          '站点文件需要未开放公网访问的存储桶',
          409,
        )
        return put(path(id), bytes, imageMime(bytes))
      },
      async delete(id) {
        const response = await request(path(id), 'DELETE')
        await response.body?.cancel()
        check(response.ok || response.status === 404, 'R2 文件删除失败', 502)
      },
      async get(id) {
        const response = await request(path(id), 'GET')
        if (response.status === 404) {
          await response.body?.cancel()
          return null
        }
        check(
          response.ok && response.body && Number(response.headers.get('content-length')) <= imageLimit,
          'R2 文件读取失败',
          502,
        )
        const reader = response.body.getReader(),
          chunks: Uint8Array<ArrayBuffer>[] = []
        let length = 0
        try {
          for (;;) {
            const part = await reader.read()
            if (part.done) break
            length += part.value.length
            if (length > imageLimit) {
              await reader.cancel()
              throw Error('oversize')
            }
            chunks.push(new Uint8Array(part.value))
          }
        } finally {
          reader.releaseLock()
        }
        return new Blob(chunks).arrayBuffer()
      },
    }
  }
  const results: NonNullable<Settings['resultStorage']> = {
    publicUrl: bucket.publicUrl && bucket.publicUrl + '/' + prefix,
    put,
    get: (file) => request(file, 'GET'),
  }
  return {
    results,
    files: bucket.siteFiles
      ? { blog: area('journal'), tickets: area('tickets'), avatars: area('avatars') }
      : undefined,
    async test() {
      const id = 'checks/' + crypto.randomUUID() + '.txt'
      const text = crypto.randomUUID()
      await put(id, new TextEncoder().encode(text), 'text/plain')
      try {
        const read = await request(id, 'GET')
        check(
          read.ok && Number(read.headers.get('content-length')) < 1024 && (await read.text()) === text,
          'R2 文件读取失败',
          502,
        )
      } finally {
        const removed = await request(id, 'DELETE').catch(() => undefined)
        await removed?.body?.cancel()
        check(removed?.ok, 'R2 测试对象未能自动清理，请检查删除权限和 checks 目录', 502)
      }
    },
  }
}

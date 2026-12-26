import { accountMail } from '../../../platform/account-mail.ts'
import { check, secret, type Input, type Settings } from '../../../platform/model.ts'
import { siteFilesLocked, type Connection, type Access, type Service } from './connect.ts'
import { validCloudflareId, validCloudflareToken } from './client.ts'
import { bucketName, bucketOrigin, s3Bucket, uploadPath } from './storage.ts'
import {
  listCloudflareAccounts,
  listCloudflareZones,
  listCloudflareSenders,
  listCloudflareBuckets,
  cloudflareBucketDomains,
  createCloudflareBucket,
} from './resources.ts'

export const invalid = 'Cloudflare 资源参数无效'

function emailConnection(
  env: Settings,
  method: Connection['method'],
  accountId: unknown,
  access: Access,
  sender: unknown,
): Connection {
  check(
    validCloudflareId(accountId) &&
      validCloudflareToken(access.token) &&
      typeof sender === 'string' &&
      sender.length <= 340 &&
      !/[\u0000-\u001f\u007f]/.test(sender),
    invalid,
  )
  const mail = accountMail({
    ...env,
    EMAIL_PROVIDER: 'cloudflare',
    EMAIL_FROM: sender,
    CLOUDFLARE_EMAIL_API_TOKEN: access.token,
    CLOUDFLARE_EMAIL_ACCOUNT_ID: accountId,
  })
  check(mail.mode === 'configured' && mail.provider === 'cloudflare', '请检查发件人和回复地址')
  if (env.EMAIL_FROM !== undefined) {
    const fixed = accountMail({
      ...env,
      EMAIL_PROVIDER: 'cloudflare',
      CLOUDFLARE_EMAIL_API_TOKEN: access.token,
      CLOUDFLARE_EMAIL_ACCOUNT_ID: accountId,
    })
    check(
      fixed.mode === 'configured' && fixed.from.toLowerCase() === mail.from.toLowerCase(),
      '发件地址必须与部署设置一致',
      409,
    )
  }
  return {
    version: secret(),
    createdAt: Date.now(),
    method,
    service: 'email',
    from: env.EMAIL_FROM ?? sender,
    accountId,
    access,
  }
}
export function supplied(env: Settings, service: Service, method: 'manual' | 'broker', data: Input): Connection {
  if (service === 'r2')
    return {
      service,
      method,
      location: s3Bucket(data),
      access: { token: '' },
      version: secret(),
      createdAt: Date.now(),
    }
  check(validCloudflareToken(data.api_token), invalid)
  return emailConnection(env, method, data.account_id, { token: data.api_token }, data.sender_email)
}

// 列表与最终保存分别在服务端核验，拒绝跨账号拼装区域、域名和桶。
export async function selection(env: Settings, service: Service, access: Access, input: Input, finish: boolean) {
  const { accountId, zoneId } = input,
    { token } = access
  const accounts = await listCloudflareAccounts(token)
  if (!accountId && !finish) return { accounts }
  check(validCloudflareId(accountId) && accounts.some((a) => a.id === accountId), invalid)
  if (service === 'email') {
    const zones = await listCloudflareZones(token, accountId)
    if (!zoneId && !finish) return { accounts, zones }
    const zone = zones.find((z) => z.id === zoneId)
    check(zone, invalid)
    const senders = (await listCloudflareSenders(token, zone.id)).filter(
      (domain) => domain === zone.name || domain.endsWith('.' + zone.name),
    )
    if (!finish) return { accounts, zones, senders }
    const connection = emailConnection(env, 'oauth', accountId, access, input.sender_email)
    check(
      connection.service === 'email' &&
        senders.includes(connection.from.split('@').at(-1)!.split('>')[0].toLowerCase()),
      invalid,
    )
    return { connection }
  }
  const buckets = await listCloudflareBuckets(token, accountId)
  if (!input.bucket_name && !finish) return { accounts, buckets }
  const name = bucketName(input.bucket_name)
  const prefix = uploadPath(input.upload_path)
  const create = input.create === true
  const siteFiles = input.siteFiles === true
  check(!siteFiles || !siteFilesLocked(env), '部署环境已指定站点存储', 409)
  if (create) {
    check(finish && !buckets.includes(name) && !input.domain, '请使用新的存储桶名称', 409)
    await createCloudflareBucket(token, accountId, name)
  } else check(buckets.includes(name), invalid)
  const domains = await cloudflareBucketDomains(token, accountId, name)
  if (!finish) return { accounts, buckets, domains }
  const publicUrl = bucketOrigin(input.domain)
  check(!publicUrl || domains.includes(new URL(publicUrl).hostname), invalid)
  check(!domains.length || (publicUrl && !siteFiles), '公开存储桶需要选择公开域名，且不能存放站点私有文件', 409)
  const connection: Connection = {
    version: secret(),
    createdAt: Date.now(),
    service,
    method: 'oauth',
    access,
    location: { accountId, bucket: name, prefix, publicUrl, siteFiles },
  }
  return { connection }
}

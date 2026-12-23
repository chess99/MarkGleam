// Adapted from TenonBox a35ae7a for MarkGleam Pages and D1. See LICENSE and NOTICE.
import { ensure, object, string, gatewayError } from './http'
import type { Env as ProviderEnv } from '../env'

export const bytes = (text: string) => new TextEncoder().encode(text)
const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
const now = () => Math.floor(Date.now() / 1000)
export const nonce = () => crypto.randomUUID().replaceAll('-', '')

export function unbase64(encoded: string) {
  try {
    return Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
  } catch {
    throw Object.assign(new Error('签名数据格式不正确'), { status: 400 })
  }
}
async function key(value: string, secret: boolean) {
  const der = unbase64(value.replace(/-----(BEGIN|END) (PRIVATE|PUBLIC) KEY-----|\\n|\s/g, ''))
  const key = await crypto.subtle.importKey(secret ? 'pkcs8' : 'spki', der, rsa, false, [
    secret ? 'sign' : 'verify',
  ])
  ensure(
    (key.algorithm as KeyAlgorithm & { modulusLength: number }).modulusLength === 2048,
    '支付密钥必须为 RSA-2048',
    503,
  )
  return key
}

export async function sign(privateKey: string, message: string) {
  const signature = await crypto.subtle.sign(rsa, await key(privateKey, true), bytes(message))
  return btoa(String.fromCharCode(...new Uint8Array(signature)))
}
export async function verify(publicKey: string, signature: string, message: string) {
  const valid = await crypto.subtle.verify(
    rsa,
    await key(publicKey, false),
    unbase64(signature),
    bytes(message),
  )
  ensure(valid, '支付签名无效', 400)
}

export function canonical(params: Record<string, string>) {
  return Object.keys(params)
    .sort()
    .map((k) => k + '=' + params[k])
    .join('&')
}

// 支付宝表单金额为元字符串，拆分整数和小数，避免浮点取整。
export function cents(value: string) {
  ensure(/^\d{1,8}(\.\d{1,2})?$/.test(value), '支付宝金额格式错误', 400)
  const [units, fraction = ''] = value.split('.')
  return Number(units) * 100 + Number(fraction.padEnd(2, '0'))
}

export async function wxVerify(env: ProviderEnv, headers: Headers, raw: string) {
  const stamp = headers.get('wechatpay-timestamp')
  const random = headers.get('wechatpay-nonce')
  const signature = headers.get('wechatpay-signature')
  const type = headers.get('wechatpay-signature-type')
  ensure(
    stamp &&
      /^\d+$/.test(stamp) &&
      Math.abs(now() - Number(stamp)) <= 300 &&
      random &&
      signature &&
      (!type || type === 'WECHATPAY2-SHA256-RSA2048') &&
      headers.get('wechatpay-serial') === env.WECHAT_PUBLIC_KEY_ID,
    '微信支付签名参数无效',
    400,
  )
  await verify(env.WECHAT_PUBLIC_KEY!, signature, stamp + '\n' + random + '\n' + raw + '\n')
}

export async function wxRequest(env: ProviderEnv, method: 'GET' | 'POST', path: string, data = '') {
  const random = nonce(),
    stamp = now()
  const signature = await sign(
    env.WECHAT_PRIVATE_KEY!,
    [method, path, stamp, random, data, ''].join('\n'),
  )
  const auth = `WECHATPAY2-SHA256-RSA2048 mchid="${env.WECHAT_MCH_ID}",nonce_str="${random}",timestamp="${stamp}",serial_no="${env.WECHAT_CERT_SERIAL}",signature="${signature}"`
  const response = await fetch('https://api.mch.weixin.qq.com' + path, {
    method,
    ...(method === 'POST' && { body: data }),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: auth,
      'Wechatpay-Serial': env.WECHAT_PUBLIC_KEY_ID!,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'MarkGleam/1',
    },
  })
  const missing = method === 'GET' && response.status === 404
  if (!response.ok && !missing) throw gatewayError(response.status)
  const raw = await response.text()
  try {
    await wxVerify(env, response.headers, raw)
  } catch (error) {
    if (missing) throw gatewayError(404)
    throw error
  }
  return { response, reply: response.status === 204 ? {} : object(JSON.parse(raw)) }
}

// 支付宝公钥模式：验签对象原始 JSON，而非重新序列化后的字段；拒绝无法精确界定的响应。
export async function aliRequest(env: ProviderEnv, method: string, biz: Record<string, unknown>) {
  const params = {
    app_id: env.ALIPAY_APP_ID!,
    method,
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    version: '1.0',
    timestamp: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' '),
    biz_content: JSON.stringify(biz),
  }
  const signature = await sign(env.ALIPAY_PRIVATE_KEY!, canonical(params))
  const response = await fetch('https://openapi.alipay.com/gateway.do', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: new URLSearchParams({ ...params, sign: signature }),
  })
  if (!response.ok) throw gatewayError(response.status)
  const raw = await response.text()
  ensure(raw.length <= 256 * 1024)
  const label = method.replaceAll('.', '_') + '_response'
  const envelope = object(JSON.parse(raw))
  const parts =
    /^\s*\{\s*"([a-z_]+)"\s*:\s*(\{[\s\S]*\})\s*,\s*"sign"\s*:\s*"([A-Za-z0-9+/=]+)"\s*\}\s*$/.exec(
      raw,
    )
  ensure(
    parts &&
      parts[1] === label &&
      Object.keys(envelope).length === 2 &&
      parts[3] === string(envelope.sign),
    '支付宝响应无法验签',
  )
  await verify(env.ALIPAY_PUBLIC_KEY!, parts[3], parts[2])
  return object(JSON.parse(parts[2]))
}

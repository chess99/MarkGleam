import { configuredOrigin } from '../contracts/site-origin.ts'
import { check, hex, type Settings } from './model.ts'
export type Sealed = { iv: string; box: string }

const encode = (text: string) => new TextEncoder().encode(text)
const decode = (text: string) => {
  if (!/^(?:[\da-f]{2})+$/i.test(text)) throw new Error('encoding')
  return Uint8Array.from(text.match(/../g)!, (v) => parseInt(v, 16))
}
const aad = (id: string) => encode('tenonbox:settings:v1:' + id)

export async function derive(env: Settings) {
  const raw = env.TENON_SETTINGS_KEY
  check(
    raw && /^[\da-f]{64}$/i.test(raw) && configuredOrigin(env)?.startsWith('https://') && env.ADMIN_EMAIL?.trim(),
    '凭据管理的部署配置不完整',
    503,
  )
  const root = await crypto.subtle.importKey('raw', decode(raw), 'HKDF', false, ['deriveKey'])
  const params = (scope: string) => ({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: encode('tenonbox:settings:v1'),
    info: encode(scope),
  })
  const key = await crypto.subtle.deriveKey(params('seal'), root, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  async function sign(parts: unknown[]) {
    const mac = await crypto.subtle.deriveKey(
      params('receipt'),
      root,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign'],
    )
    return hex(await crypto.subtle.sign('HMAC', mac, encode(JSON.stringify(parts))))
  }
  return { key, sign }
}

export async function seal(key: CryptoKey, id: string, value: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(id) }, key, encode(value))
  return { iv: hex(iv.buffer), box: hex(box) }
}

export async function open(key: CryptoKey, id: string, entry: Sealed) {
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: decode(entry.iv),
      additionalData: aad(id),
    },
    key,
    decode(entry.box),
  )
  return new TextDecoder('utf-8', { fatal: true }).decode(plain)
}

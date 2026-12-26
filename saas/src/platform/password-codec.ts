import { check, hex, secret } from './model.ts'

// Workers 限制单次 PBKDF2 调用最多 100000 轮。两种运行时采用相同的六段串联派生。
export async function derive(password: string, salt: string) {
  const encode = new TextEncoder()
  let bytes = encode.encode(password)
  for (let i = 0; i < 6; i++) {
    const key = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveBits'])
    bytes = new Uint8Array(await crypto.subtle.deriveBits({
      name: 'PBKDF2', hash: 'SHA-256', iterations: 100000, salt: encode.encode(salt + ':' + i),
    }, key, 256))
  }
  return 'v1$' + salt + '$' + hex(bytes.buffer)
}
export async function newPassword(value: unknown) {
  check(typeof value === 'string' && value.length >= 10 && value.length <= 128, '密码长度应为 10 至 128 个字符')
  return derive(value, secret())
}
export async function verifyPassword(value: unknown, encoded?: string) {
  check(typeof value === 'string' && value.length <= 128, '邮箱或密码错误', 401)
  const result = await derive(value, encoded?.split('$')[1] || secret())
  let diff = encoded ? 0 : 1
  for (let i = 0; i < result.length; i++) diff |= result.charCodeAt(i) ^ (encoded?.charCodeAt(i) || 0)
  check(diff === 0, '邮箱或密码错误', 401)
}
// Better Auth expects a boolean verifier rather than the application HTTP error.
export const workersPassword = {
  hash: newPassword,
  async verify({ hash, password }: { hash: string; password: string }): Promise<boolean> {
    if (typeof password !== 'string' || password.length > 128) return false
    try {
      await verifyPassword(password, hash)
      return true
    } catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 401) return false
      throw error
    }
  },
}

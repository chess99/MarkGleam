import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { readSync } from 'node:fs'

export class ArchiveError extends Error {}

export function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ArchiveError(message)
}

const signature = Buffer.from('TENONDB3')
const maxBytes = 16 * 1024 * 1024
const invalid = '快照损坏或备份口令不正确'

function derive(password: string, salt: Buffer) {
  ensure(password.length >= 16, '请通过 TENON_BACKUP_PASSWORD 提供至少 16 个字符的独立备份口令')
  return scryptSync(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })
}

// 每个文件有随机盐和随机 IV 前缀。帧序号参与 GCM 认证，不能重排、复制或截断。
// 文件头为签名、16 字节盐、8 字节前缀；每帧包含 4 字节长度、密文和 16 字节标签。
function framing(header: Buffer, password: string) {
  ensure(header.subarray(0, 8).equals(signature), '快照格式不受支持')
  const key = derive(password, header.subarray(8, 24))
  const iv = Buffer.alloc(12)
  header.copy(iv, 0, 24)
  let sequence = 0
  return { key, next() {
    ensure(sequence <= 0xffff_ffff, '快照超出分帧上限')
    iv.writeUInt32BE(sequence++, 8)
    return iv
  } }
}

export function encoder(password: string) {
  const header = Buffer.concat([signature, randomBytes(24)])
  const { key, next } = framing(header, password)
  return { header, frame(value: unknown) {
    const bytes = Buffer.from(JSON.stringify(value) + '\n')
    ensure(bytes.length <= maxBytes, '快照单帧数据过大')
    const size = Buffer.alloc(4)
    size.writeUInt32BE(bytes.length)
    const cipher = createCipheriv('aes-256-gcm', key, next())
    cipher.setAAD(Buffer.concat([header, size]))
    return Buffer.concat([size, cipher.update(bytes), cipher.final(), cipher.getAuthTag()])
  } }
}

// CLI 用文件描述符逐帧读取。内存入口仅供程序内小快照和测试使用。
export function* decodeFrames(input: number | Buffer, password: string): Generator<unknown> {
  let position = 0
  function take(length: number, eof = false) {
    if (Buffer.isBuffer(input)) {
      const chunk = input.subarray(position, position + length)
      ensure(eof || chunk.length === length, invalid)
      position += length
      return chunk
    }
    const bytes = Buffer.allocUnsafe(length)
    let offset = 0
    while (offset < length) {
      const count = readSync(input, bytes, offset, length - offset, position)
      if (!count && eof) return bytes.subarray(0, offset)
      ensure(count > 0, invalid)
      offset += count
      position += count
    }
    return bytes
  }
  const header = take(32)
  const { key, next } = framing(header, password)
  for (;;) {
    const size = take(4)
    const length = size.readUInt32BE()
    ensure(length > 0 && length <= maxBytes, invalid)
    const data = take(length)
    const decoder = createDecipheriv('aes-256-gcm', key, next())
    decoder.setAAD(Buffer.concat([header, size]))
    decoder.setAuthTag(take(16))
    let value: unknown
    try {
      value = JSON.parse(Buffer.concat([decoder.update(data), decoder.final()]).toString('utf8'))
    } catch { throw new ArchiveError(invalid) }
    if (value === null) {
      ensure(!take(1, true).length, invalid)
      return
    }
    yield value
  }
}

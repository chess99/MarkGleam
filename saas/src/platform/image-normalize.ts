import { check } from './model.ts'

type Bytes = Uint8Array<ArrayBuffer>
const invalid = 'Invalid or unsupported still image'
function valid(value: unknown): asserts value { check(value, invalid, 415) }
function dimensions(w: number, h: number) {
  valid(w > 0 && h > 0 && w <= 4096 && h <= 4096 && w * h <= 2_000_000)
}

// 只读 TIFF 首个目录中的 Orientation（SHORT，单值），不跟随缩略图或 GPS 等指针。
function orientation(app1: Bytes): number | undefined {
  if (app1.length < 32 || ![69,120,105,102,0,0].every((value, i) => app1[i] === value)) return
  const tiff = new DataView(app1.buffer, app1.byteOffset + 6, app1.length - 6)
  const order = tiff.getUint16(0), little = order === 0x4949
  if ((!little && order !== 0x4d4d) || tiff.getUint16(2,little) !== 42) return
  const directory = tiff.getUint32(4,little)
  if (directory < 8 || directory + 2 > tiff.byteLength) return
  const count = tiff.getUint16(directory,little)
  if (directory + 2 + count * 12 + 4 > tiff.byteLength) return
  for (let i = 0; i < count; i++) {
    const tag = directory + 2 + i * 12
    if (tiff.getUint16(tag,little) !== 0x0112) continue
    if (tiff.getUint16(tag + 2,little) !== 3 || tiff.getUint32(tag + 4,little) !== 1) return
    const value = tiff.getUint16(tag + 8,little)
    if (value >= 1 && value <= 8) return value
  }
}

// 浏览器原生应用旋转和镜像。重新构造仅含方向的 APP1，杜绝复用原文件中的偏移、填充或私密字段。
function retainOrientation(bytes: Bytes, kept: number, value: number | undefined) {
  if (!value || value === 1) return bytes.subarray(0, kept)
  const app1 = Uint8Array.of(
    0xff,0xe1,0,34, 69,120,105,102,0,0, 0x4d,0x4d,0,42,0,0,0,8,
    0,1, 1,0x12,0,3,0,0,0,1, 0,value,0,0, 0,0,0,0,
  )
  // 验证过的原 APP1 至少同样长，移除它后可以原地插入新段。
  valid(kept + app1.length <= bytes.length)
  bytes.copyWithin(2 + app1.length, 2, kept)
  bytes.set(app1, 2)
  return bytes.subarray(0, kept + app1.length)
}

// 在上传缓冲区内压紧保留的段。只读取容器和编码头，不展开完整的 RGBA 位图。
function jpeg(bytes: Bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  valid(bytes[0] === 0xff && bytes[1] === 0xd8)
  let at = 2, kept = 2, segments = 0, components = 0, scans = 0
  let quantized = false, huffman = false
  let direction: number | undefined
  while (at < bytes.length) {
    const start = at
    valid(++segments <= 4096 && bytes[at++] === 0xff)
    while (bytes[at] === 0xff) at++
    const tag = bytes[at++]
    if (tag === 0xd9) {
      valid(scans > 0 && at === bytes.length)
      bytes[kept++] = 0xff
      bytes[kept++] = 0xd9
      return retainOrientation(bytes, kept, direction)
    }
    valid(at + 2 <= bytes.length)
    const length = view.getUint16(at)
    const data = at + 2, end = at + length
    valid(length >= 2 && end <= bytes.length)
    at = end
    if (tag === 0xe1) direction ??= orientation(bytes.subarray(data,end))
    // APPn 包括 EXIF、XMP、ICC、内嵌缩略图；COM 可以包含任意文本。
    if ((tag >= 0xe0 && tag <= 0xef) || tag === 0xfe) continue
    if (tag === 0xc0 || tag === 0xc1 || tag === 0xc2) {
      valid(!components && length >= 11 && bytes[data] === 8)
      dimensions(view.getUint16(data + 3), view.getUint16(data + 1))
      components = bytes[data + 5]
      valid((components === 1 || components === 3) && length === 8 + 3 * components)
    } else if (tag === 0xdb) {
      valid(length >= 67)
      quantized = true
    } else if (tag === 0xc4) {
      valid(length >= 20)
      huffman = true
    } else if (tag === 0xdd) valid(length === 4)
    else if (tag === 0xda) {
      valid(quantized && huffman && components && ++scans <= 128 && length >= 8 &&
        bytes[data] > 0 && bytes[data] <= components && length === 6 + 2 * bytes[data])
      // 跳过熵编码数据中的字节填充和重启标记，要求每个扫描都有正文和结束标记。
      while (at < bytes.length) {
        const next = bytes.indexOf(0xff, at)
        valid(next >= 0)
        at = next
        const marker = bytes[at + 1]
        if (marker !== 0 && !(marker >= 0xd0 && marker <= 0xd7)) break
        at += 2
      }
      valid(at > end && at < bytes.length)
    } else valid(false)
    if (kept !== start) bytes.copyWithin(kept, start, at)
    kept += at - start
  }
  valid(false)
}

function webp(bytes: Bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4))
  valid(bytes.length >= 20 && tag(0) === 'RIFF' && tag(8) === 'WEBP' && view.getUint32(4, true) === bytes.length - 8)
  let width = 0, height = 0, xw = 0, xh = 0, chunks = 0, kept = 12, alpha = false
  for (let at = 12; at < bytes.length;) {
    valid(++chunks <= 32 && at + 8 <= bytes.length)
    const type = tag(at), n = view.getUint32(at + 4, true), p = at + 8, end = p + n + (n % 2)
    valid(end <= bytes.length && (!(n % 2) || bytes[end - 1] === 0))
    if (type === 'VP8X') {
      valid(at === 12 && n === 10 && !(bytes[p] & 0xc3) && !bytes[p+1] && !bytes[p+2] && !bytes[p+3])
      bytes[p] &= 0x10 // 仅保留透明通道标记，去除元数据标记，动画在上一步拒绝。
      xw = 1 + (view.getUint32(p + 4, true) & 0xffffff)
      xh = 1 + (bytes[p + 7] | bytes[p + 8] << 8 | bytes[p + 9] << 16)
      dimensions(xw, xh)
    } else if (type === 'VP8L') {
      valid(!width && !alpha && n > 5 && bytes[p] === 0x2f && !(bytes[p + 4] & 0xe0))
      const size = view.getUint32(p + 1, true)
      width = 1 + (size & 16383)
      height = 1 + ((size >>> 14) & 16383)
    } else if (type === 'VP8 ') {
      valid(!width && n > 10 && !(bytes[p] & 1) && bytes[p + 3] === 157 && bytes[p + 4] === 1 && bytes[p + 5] === 42)
      valid((view.getUint32(p, true) & 0xffffff) >>> 5 <= n - 10)
      width = view.getUint16(p + 6, true) & 16383
      height = view.getUint16(p + 8, true) & 16383
    } else if (type === 'ALPH') {
      valid(!alpha && !width && xw && bytes[20] === 0x10 && n > 1 && !(bytes[p] & 0xc2))
      alpha = true
    } else {
      valid(xw && ['ICCP', 'EXIF', 'XMP '].includes(type))
      at = end
      continue
    }
    if (kept !== at) bytes.copyWithin(kept, at, end)
    kept += end - at
    at = end
  }
  dimensions(width, height)
  valid(!xw || (xw === width && xh === height))
  view.setUint32(4, kept - 8, true)
  return bytes.subarray(0, kept)
}

export function normalizeImage(type: string, bytes: Bytes): Bytes {
  if (type === 'image/jpeg') return jpeg(bytes)
  valid(type === 'image/webp')
  return webp(bytes)
}

// Adapted from TenonBox a35ae7a for MarkGleam Pages and D1. See LICENSE and NOTICE.
import { ensure } from './http'

// 微信 Native 链接使用固定版本 6-L 的字节模式，两个数据块各 68 字节、18 字节纠错。
// 整个过程只在本地进行，支付链接无需传给第三方二维码服务。
function multiply(a: number, b: number) {
  let result = 0
  while (b > 0) {
    if (b & 1) result ^= a
    a = (a << 1) ^ (a & 128 ? 0x11d : 0)
    b >>= 1
  }
  return result
}

function encodeBlock(block: number[]) {
  let polynomial = [1],
    root = 1
  for (let i = 0; i < 18; i++) {
    const next = [...polynomial, 0]
    polynomial.forEach((v, j) => {
      next[j + 1] ^= multiply(v, root)
    })
    polynomial = next
    root = multiply(root, 2)
  }
  const remainder = [...block, ...Array(18).fill(0)]
  for (let i = 0; i < block.length; i++) {
    const factor = remainder[i]
    polynomial.forEach((v, j) => {
      remainder[i + j] ^= multiply(factor, v)
    })
  }
  return [...block, ...remainder.slice(block.length)]
}

function codewords(input: string) {
  const bytes = new TextEncoder().encode(input)
  ensure(bytes.length <= 134)
  const data = [0x40 | (bytes.length >> 4)]
  let tail = bytes.length << 4
  for (const value of bytes) {
    data.push((tail & 0xf0) | (value >> 4))
    tail = value << 4
  }
  data.push(tail & 0xf0)
  for (let i = 0; data.length < 136; i++) data.push(i % 2 === 0 ? 0xec : 0x11)
  const left = encodeBlock(data.slice(0, 68))
  const right = encodeBlock(data.slice(68))
  return left.flatMap((byte, i) => [byte, right[i]])
}

export function paymentQR(input: string) {
  const size = 41
  const matrix = Array.from({ length: size }, () => Array<number>(size).fill(-1))
  for (let i = 0; i < size; i++) matrix[6][i] = matrix[i][6] = 1 - (i % 2)
  for (const [cx, cy, radius] of [
    [3, 3, 4],
    [37, 3, 4],
    [3, 37, 4],
    [34, 34, 2],
  ]) {
    for (let y = Math.max(0, cy - radius); y <= Math.min(size - 1, cy + radius); y++) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(size - 1, cx + radius); x++) {
        const ring = Math.max(Math.abs(cx - x), Math.abs(cy - y))
        matrix[y][x] = Number(radius === 4 ? ring < 2 || ring === 3 : ring !== 1)
      }
    }
  }
  // 固定使用掩码 0，其 L 级格式信息含 BCH 纠错位。
  for (let i = 0; i < 15; i++) {
    const bit = (0x77c4 >> i) & 1
    if (i <= 7) matrix[i < 6 ? i : i + 1][8] = bit
    else matrix[8][i === 8 ? 7 : 14 - i] = bit
    if (i < 8) matrix[8][size - 1 - i] = bit
    else matrix[size - 15 + i][8] = bit
  }
  matrix[size - 8][8] = 1
  const words = codewords(input)
  let offset = 0,
    up = true
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--
    for (let i = 0; i < size; i++) {
      const y = up ? size - 1 - i : i
      for (const x of [col, col - 1]) {
        if (matrix[y][x] !== -1) continue
        const bit = (words[offset >>> 3] >>> (7 - (offset % 8))) & 1
        matrix[y][x] = bit ^ Number((x + y) % 2 === 0)
        offset++
      }
    }
    up = !up
  }
  const path = matrix
    .map((row, y) => row.map((v, x) => (v ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join(''))
    .join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 49 49" shape-rendering="crispEdges"><rect width="49" height="49" fill="white"/><path d="${path}"/></svg>`
  return 'data:image/svg+xml;base64,' + btoa(svg)
}

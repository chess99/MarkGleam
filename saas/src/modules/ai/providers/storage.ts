import { ensure, https } from "../../../providers/http.ts"
import type { ProviderEnv } from "../../../providers/types.ts"

const encode = (value: string) => new TextEncoder().encode(value)
const hex = (value: ArrayBuffer) => Array.from(new Uint8Array(value), b => b.toString(16).padStart(2, "0")).join("")
const sha = async (data: Uint8Array<ArrayBuffer>) => hex(await crypto.subtle.digest("SHA-256", data))

export function hasBucket(env: ProviderEnv) {
  return Boolean(env.S3_ENDPOINT && env.S3_REGION && env.S3_BUCKET && env.S3_ACCESS_KEY_ID &&
    env.S3_SECRET_ACCESS_KEY && env.S3_PUBLIC_URL)
}

export function hasStorage(env: ProviderEnv) {
  return !!env.resultStorage || hasBucket(env) || Boolean(env.IMAGE_PUT_URL && env.IMAGE_WRITE_TOKEN && env.IMAGE_PUBLIC_URL)
}

// S3 路径式 PUT，桶名和文件名只使用无需额外路径转义的字符，签名范围与实际请求一致。
export async function signedPut(env: ProviderEnv, file: string, mime: string,
                                bytes: Uint8Array<ArrayBuffer>, date: Date) {
  const target = https(env.S3_ENDPOINT)
  ensure(target.pathname === "/" && !target.search && !target.hash && /^[a-z0-9][a-z0-9.-]+$/.test(env.S3_BUCKET!))
  ensure(/^[a-z0-9-]+\.[a-z0-9]+$/.test(file))
  target.pathname = "/" + env.S3_BUCKET + "/" + file
  const { AwsV4Signer } = await import('aws4fetch')
  const signed = await new AwsV4Signer({
    method: 'PUT', url: target.href, service: 's3', region: env.S3_REGION,
    accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY!, sessionToken: env.S3_SESSION_TOKEN,
    datetime: date.toISOString().replace(/[:-]|\.\d+/g, ''), allHeaders: true,
    headers: { 'content-type': mime, 'x-amz-content-sha256': await sha(bytes) },
  }).sign()
  return { target, headers: Object.fromEntries(signed.headers) }
}

// 同一任务的同一内容始终写同一键，领取进程中断后可重取原预测，避免产生新的对象名。
// 与业务主键脱钩，不能从已知任务编号单独推算公开文件地址。
async function objectId(taskId: string, bytes: Uint8Array<ArrayBuffer>) {
  const hash = await sha(encode(taskId + ':' + await sha(bytes)))
  return [hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20,32)].join('-')
}

async function sameBytes(response: Response, expected: Uint8Array) {
  if (!response.ok || !response.body) { await response.body?.cancel(); return false }
  const reader = response.body.getReader()
  let offset = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return offset === expected.length
      if (offset + value.length > expected.length) return false
      for (const byte of value) if (byte !== expected[offset++]) return false
    }
  } finally { await reader.cancel(); reader.releaseLock() }
}

export async function storeMedia(env: ProviderEnv, bytes: Uint8Array<ArrayBuffer>, mime: string, ext: string, taskId:string) {
  ensure(hasStorage(env))
  ensure(/^[a-zA-Z0-9_-]{1,128}$/.test(taskId) && /^(png|jpg|webp|mp3|wav|mp4)$/.test(ext))
  const file = await objectId(taskId, bytes) + "." + ext
  if (env.resultStorage) {
    try { await env.resultStorage.put(file, bytes, mime) }
    catch (error) {
      // 条件写可能已由中断的前一个领取者完成。私有读取核对全部字节后才能结算。
      if (!await sameBytes(await env.resultStorage.get(file), bytes)) throw error
    }
    return (env.resultStorage.publicUrl ?? '/api/tasks/'+taskId+'/object')+'/'+file
  }
  const read = https(hasBucket(env) ? env.S3_PUBLIC_URL : env.IMAGE_PUBLIC_URL)
  read.pathname = read.pathname.replace(/\/?$/, "/" + file)
  let target: URL, headers: Record<string, string>
  if (hasBucket(env)) {
    const signed = await signedPut(env, file, mime, bytes, new Date())
    target = signed.target
    headers = signed.headers
  } else {
    target = https(env.IMAGE_PUT_URL)
    target.pathname = target.pathname.replace(/\/?$/, "/" + file)
    headers = { "Content-Type": mime, Authorization: "Bearer " + env.IMAGE_WRITE_TOKEN }
  }
  const response = await fetch(target, {
    method: "PUT", redirect: "error", signal: AbortSignal.timeout(30000), headers, body: bytes,
  })
  ensure(response.ok)
  return read.href
}

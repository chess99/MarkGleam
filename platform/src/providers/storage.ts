import { ensure, https } from "./http.ts"
import type { ProviderEnv } from "./types.ts"

const encode = (value: string) => new TextEncoder().encode(value)
const hex = (value: ArrayBuffer) => Array.from(new Uint8Array(value), b => b.toString(16).padStart(2, "0")).join("")
const sha = async (data: Uint8Array<ArrayBuffer>) => hex(await crypto.subtle.digest("SHA-256", data))

async function sign(secret: BufferSource, text: string) {
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return crypto.subtle.sign("HMAC", key, encode(text))
}

export function hasBucket(env: ProviderEnv) {
  return Boolean(env.S3_ENDPOINT && env.S3_REGION && env.S3_BUCKET && env.S3_ACCESS_KEY_ID &&
    env.S3_SECRET_ACCESS_KEY && env.S3_PUBLIC_URL)
}

export function hasStorage(env: ProviderEnv) {
  return hasBucket(env) || Boolean(env.IMAGE_PUT_URL && env.IMAGE_WRITE_TOKEN && env.IMAGE_PUBLIC_URL)
}

// S3 路径式 PUT，桶名和文件名只使用无需额外路径转义的字符，签名范围与实际请求一致。
export async function signedPut(env: ProviderEnv, file: string, mime: string,
                                bytes: Uint8Array<ArrayBuffer>, date: Date) {
  const target = https(env.S3_ENDPOINT)
  ensure(target.pathname === "/" && !target.search && !target.hash && /^[a-z0-9][a-z0-9.-]+$/.test(env.S3_BUCKET!))
  ensure(/^[a-z0-9-]+\.[a-z0-9]+$/.test(file))
  target.pathname = "/" + env.S3_BUCKET + "/" + file
  const stamp = date.toISOString().replace(/[:-]|\.\d+/g, "")
  const day = stamp.slice(0, 8)
  const region = env.S3_REGION!
  const scope = day + "/" + region + "/s3/aws4_request"
  const digest = await sha(bytes)
  const labels: Record<string, string> = {
    "content-type": mime, host: target.host, "x-amz-content-sha256": digest, "x-amz-date": stamp,
  }
  if (env.S3_SESSION_TOKEN) labels["x-amz-security-token"] = env.S3_SESSION_TOKEN
  const names = Object.keys(labels).sort()
  const headers = names.map(k => k + ":" + labels[k].trim() + "\n").join("")
  const canonical = ["PUT", target.pathname, "", headers, names.join(";"), digest].join("\n")
  const message = ["AWS4-HMAC-SHA256", stamp, scope, await sha(encode(canonical))].join("\n")
  let key = await sign(encode("AWS4" + env.S3_SECRET_ACCESS_KEY), day)
  for (const part of [region, "s3", "aws4_request"]) key = await sign(key, part)
  const authorization = "AWS4-HMAC-SHA256 Credential=" + env.S3_ACCESS_KEY_ID + "/" + scope +
    ", SignedHeaders=" + names.join(";") + ", Signature=" + hex(await sign(key, message))
  delete labels.host
  return { target, headers: { ...labels, authorization } }
}

export async function storeMedia(env: ProviderEnv, bytes: Uint8Array<ArrayBuffer>, mime: string, ext: string) {
  ensure(hasStorage(env))
  const file = crypto.randomUUID() + "." + ext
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

import { taskResult, taskTimedOut, timeout } from '../domain/settlement.ts'
import { hasBucket, storeMedia } from "./storage.ts"
import { history } from "../domain/generation.ts"
import { execute } from "../../../domain/index.ts"
import type { Context, DomainState } from '../../../domain/model.ts'
import type { Task } from '../domain/model.ts'
import { ensure, first, https, object, post, string } from "../../../providers/http.ts"
import { allowedOutput, enqueue, poll, type Queue } from "./queue.ts"
import { isOpenRouter, modelConfig } from '../config.ts'
import type { Mutate, ProviderEnv } from '../../../providers/types.ts'

async function storePng(base64: string, env: ProviderEnv, taskId:string) {
  ensure(base64.length < 28_000_000)
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  ensure([137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n))
  return storeMedia(env, bytes, "image/png", "png", taskId)
}

async function generate(env: ProviderEnv, task: Task, model: string, messages: ReturnType<typeof history>) {
  const prompt = task.prompt
  if (model === "gemini") {
    const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(env.GEMINI_MODEL ?? "gemini-2.5-flash") + ":generateContent"
    const reply = await post(endpoint, { "x-goog-api-key": env.GEMINI_API_KEY! },
      { contents: messages.map(m => ({ role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }] })), generationConfig: { maxOutputTokens: 4096 } }, 90000)
    const parts = object(first(reply.candidates).content).parts
    ensure(Array.isArray(parts))
    return parts.map(p => object(p)).filter(p => p.thought !== true).map(p => string(p.text)).join("")
  }
  const base = https(env.OPENAI_BASE_URL || "https://api.openai.com/v1").href.replace(/\/$/, "")
  const headers = { Authorization: "Bearer " + env.OPENAI_API_KEY }
  if (task.kind === "image") {
    const size = task.style.endsWith(":3:4") ? "1024x1536" :
      task.style.endsWith(":1:1") ? "1024x1024" : "1536x1024"
    const reply = await post(base + "/images/generations", headers, {
      model: env.OPENAI_IMAGE_MODEL ?? "gpt-image-1.5", prompt: prompt + "\nStyle: " + task.style,
      size, n: 1, output_format: "png", quality: "medium",
    }, 150000)
    return storePng(string(first(reply.data).b64_json), env, task.id)
  }
  const reply = await post(base + "/chat/completions", headers, {
    model: env.OPENAI_MODEL ?? "gpt-4.1-mini", messages,
    ...(isOpenRouter(env) ? { max_tokens: 4096 } : { max_completion_tokens: 4096 }),
  }, 90000)
  return string(object(first(reply.choices).message).content)
}

// 领取和回写都检查时限，防止迟到的结果延长预占或在超时后扣款。
function finishOverdue(s: DomainState, ctx: Context, task: Task) {
  if (!taskTimedOut(task, ctx.now)) return false
  timeout(s, task, ctx.now)
  return true
}

export async function runModel(env: ProviderEnv, mutate: Mutate, data: Record<string, unknown>) {
  const { provider, taskId } = data
  if (provider === "replicate" || provider === "fal" || provider === "kie") return predict(env, mutate, taskId, provider)
  const enabled = modelConfig(env)
  ensure(typeof provider === "string" && enabled.models.includes(provider), "模型未启用", 400)
  // 先持久化领取标记，CAS 重试范围内只读取和修改状态，网络请求只在提交后发起。
  const claim = await mutate((s, ctx) => {
    const task = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    ensure(task, "任务不存在", 404)
    if (task.status !== "pending") return { result: taskResult(task) }
    ensure(!task.chatModel, "请从对话流恢复本轮", 409)
    ensure(task.kind === "text" || (task.kind === "image" && provider === "openai" && enabled.images),
      "此模型不支持该任务", 400)
    ensure(!task.provider || task.provider === provider, "任务已绑定其他模型", 409)
    if (finishOverdue(s, ctx, task)) return { result: taskResult(task) }
    ensure(task.dispatchedAt === undefined, "该任务正在生成", 409)
    task.dispatchedAt = ctx.now
    task.provider = provider
    return { task, messages: history(s, task) }
  }, { taskId })
  if (claim.result) return claim.result
  let output: string | undefined
  try {
    const result = (await generate(env, claim.task, provider, claim.messages)).trim()
    if (result.length && result.length <= 32000) output = result
  } catch {
    // 不持久化供应商原始错误，里面可能包含密钥、用户输入或暂存链接。
  }
  return mutate((s, ctx) => {
    const current = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    ensure(current, "任务不存在", 404)
    if (current.status !== "pending" || finishOverdue(s, ctx, current)) return taskResult(current)
    execute(s, { ...ctx, user: null }, "system.finish", output ?
      { taskId, success: true, output } : { taskId, success: false, error: "生成服务暂时不可用" })
    return taskResult(current)
  }, { taskId })
}

type InvalidDownload = "download_address" | "download_unconfirmed" | "download_rejected" | "download_oversized" | "download_format"
class DownloadFailure extends Error {
  readonly reason: InvalidDownload
  constructor(reason: InvalidDownload) { super(reason); this.reason = reason }
}
async function fetchOutput(provider: Queue, task: Task, output: unknown) {
  let url: URL
  try {
    url = https(Array.isArray(output) ? output[0] : output)
    ensure(allowedOutput(provider, url))
  } catch { throw new DownloadFailure("download_address") }
  const signal = AbortSignal.timeout(30000)
  // 只重试明确的下载超时，不把重定向或其他网络错误当作暂时故障。
  const read = <T>(operation: Promise<T>) => operation.catch((error: unknown) => {
    if (signal.aborted && (error === signal.reason ||
        (error instanceof DOMException && error.name === "AbortError"))) return undefined
    throw new DownloadFailure("download_unconfirmed")
  })
  const response = await read(fetch(url, { redirect: "error", signal }))
  if (!response) return { retry: "download_timeout" } as const
  if (response.status === 408 || response.status === 429 ||
      (response.status >= 500 && response.status < 600)) {
    void response.body?.cancel().catch(() => {})
    return { retry: response.status === 429 ? "download_throttled" :
      response.status === 408 ? "download_timeout" : "download_unavailable" } as const
  }
  return readMedia(task, response, read)
}

async function readMedia(task: Task, response: Response, read: <T>(p:Promise<T>) => Promise<T | undefined>) {
  const max = 24 * 1024 * 1024
  const declared = Number(response.headers.get("content-length"))
  if (!response.ok || !response.body || !Number.isSafeInteger(declared) || declared < 0 || declared > max) {
    void response.body?.cancel().catch(() => {})
    throw new DownloadFailure(response.ok && response.body ? "download_oversized" : "download_rejected")
  }
  const reader = response.body.getReader()
  const blocks: Uint8Array[] = []
  let length = 0
  while (true) {
    const next = await read(reader.read())
    if (!next) return { retry: "download_timeout" } as const
    if (next.done) break
    length += next.value.length
    if (length > max) {
      await reader.cancel()
      throw new DownloadFailure("download_oversized")
    }
    blocks.push(next.value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const block of blocks) {
    bytes.set(block, offset)
    offset += block.length
  }
  const tag = (start: number, value: string) =>
    Array.from(value).every((v, i) => bytes[i + start] === v.charCodeAt(0))
  if (task.kind === "image") {
    if (tag(0, "\x89PNG\r\n\x1a\n")) return { bytes, mime: "image/png", ext: "png" }
    if (tag(0, "\xff\xd8\xff")) return { bytes, mime: "image/jpeg", ext: "jpg" }
    if (tag(0, "RIFF") && tag(8, "WEBP")) return { bytes, mime: "image/webp", ext: "webp" }
  }
  if (task.kind === "music") {
    if (tag(0, "RIFF") && tag(8, "WAVE")) return { bytes, mime: "audio/wav", ext: "wav" }
    if (tag(0, "ID3") || (bytes[0] === 255 && (bytes[1] & 224) === 224)) {
      return { bytes, mime: "audio/mpeg", ext: "mp3" }
    }
  }
  if (task.kind === "video" && tag(4, "ftyp")) return { bytes, mime: "video/mp4", ext: "mp4" }
  throw new DownloadFailure("download_format")
}

// Resolve from a trusted storage prefix, never fetch an arbitrary task URL or forward request credentials.
export async function downloadWork(env: ProviderEnv, task: Task, preview=false, range?:string|null) {
  ensure(task.status === 'succeeded' && task.output && task.kind !== 'text', '作品不存在', 404)
  const filename=task.output.split('/').at(-1)!
  const bucket=env.resultStorage
  const internal='/api/tasks/'+task.id+'/object/'
  if (bucket && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(?:png|jpg|webp|mp3|wav|mp4)$/.test(filename) &&
      (task.output===internal+filename || (bucket.publicUrl && task.output===bucket.publicUrl+'/'+filename))) {
    const data=await readMedia(task,await bucket.get(filename),p=>p)
    ensure(data.bytes && data.mime && data.ext,'文件不可用',502)
    const headers=new Headers({'content-type':data.mime,'cache-control':'private, no-store','accept-ranges':'bytes',
      'content-disposition':(preview?'inline':'attachment')+`; filename="${task.id}.${data.ext}"`,
      'x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"})
    const size=data.bytes.length
    if(preview && range){
      const match=/^bytes=(\d*)-(\d*)$/.exec(range)
      const first=match?.[1]?Number(match[1]):Math.max(0,size-Number(match?.[2]))
      const last=match?.[1] && match[2]?Math.min(Number(match[2]),size-1):size-1
      if(!match || !Number.isSafeInteger(first) || first>last)return new Response(null,{status:416,headers:{'content-range':'bytes */'+size}})
      headers.set('content-range',`bytes ${first}-${last}/${size}`)
      return new Response(data.bytes.slice(first,last+1),{headers,status:206})
    }
    return new Response(data.bytes,{headers})
  }
  ensure(!preview,'作品不存在',404)
  let target: URL
  try {
    const source = https(task.output)
    const filename = source.pathname.split('/').at(-1) ?? ''
    ensure(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(?:png|jpg|webp|mp3|wav|mp4)$/.test(filename))
    const base = https(hasBucket(env) ? env.S3_PUBLIC_URL : env.IMAGE_PUBLIC_URL)
    ensure(!base.search && !base.hash && !base.port && base.hostname.includes('.') &&
      !/^[0-9.]+$|\.(?:localhost|local|internal|lan)$/.test(base.hostname))
    base.pathname = base.pathname.replace(/\/?$/, '/' + filename)
    ensure(base.href === source.href)
    target = base
  } catch { throw new DownloadFailure('download_address') }
  const data = await readMedia(task, await fetch(target,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(30_000)}), p=>p)
  ensure(data.bytes && data.mime && data.ext, '文件不可用', 502)
  return new Response(data.bytes,{headers:{'content-type':data.mime, 'content-disposition':`attachment; filename="${task.id}.${data.ext}"`,
    'cache-control':'private, no-store', 'x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"}})
}

// 用户入口可首次派发，后台入口只复查已知的上游编号。租约覆盖查询、下载及持久化。
export const pollLease = 120_000
export async function predict(env: ProviderEnv, mutate: Mutate, taskId: unknown, provider: Queue, resumeOnly = false) {
  const claim = await mutate((s, ctx) => {
    const task = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    ensure(task, "任务不存在", 404)
    if (task.status !== "pending") return { result: taskResult(task) }
    if (resumeOnly && (!task.predictionId || task.provider !== provider || (task.nextPollAt ?? 0) > ctx.now))
      return { result: taskResult(task) }
    if (finishOverdue(s, ctx, task)) return { result: taskResult(task) }
    // 失联的存储阶段也受同一租约保护。同一结果有稳定的存储键，旧领取者不能结算新领取。
    if ((task.dispatchedAt !== undefined && !task.predictionId) ||
        (task.pollingAt !== undefined && ctx.now - task.pollingAt < pollLease)) return { result: taskResult(task) }
    const enabled = modelConfig(env)
    const configured = provider === "replicate" ? enabled.replicate.includes(task.kind)
      : task.kind === "image" && enabled.imageProviders.includes(provider)
    if (resumeOnly && !configured) {
      task.progress = "configuration_missing"
      task.nextPollAt = ctx.now + 60_000
      return { result: taskResult(task) }
    }
    ensure(configured, "模型未启用", 400)
    ensure(!task.provider || task.provider === provider, "任务已绑定其他模型", 409)
    task.provider = provider
    task.dispatchedAt ??= ctx.now
    task.pollingAt = ctx.now
    task.progress = task.predictionId ? "checking_status" : "dispatching"
    return { task }
  }, { taskId })
  if (claim.result) return claim.result
  const { task } = claim
  let predictionId = task.predictionId
  let progress = predictionId ? "status_invalid" : "dispatch_unconfirmed"
  let pending = false
  let output: string | undefined
  // 在每个跨网络边界前复核领取记录；CAS 重试中只修改本地状态。
  const checkpoint = (stage: "downloading" | "storing") => mutate((s, ctx) => {
    const current = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    if (!current || current.status !== "pending" || current.pollingAt !== task.pollingAt ||
        current.predictionId !== predictionId || finishOverdue(s, ctx, current)) return false
    current.progress = stage
    return true
  }, { taskId })
  if (!predictionId) {
    // POST 返回失败（包括响应丢失）均不允许自动重发。
    try {
      predictionId = await enqueue(provider, env, task)
      pending = true
      progress = "provider_running"
    } catch { /* 不保存上游原始错误。 */ }
  } else {
    const result = await poll(provider, env, predictionId).catch(() => null)
    if (result?.state === "pending") { pending = true; progress = result.reason }
    if (result?.state === "failed") progress = "provider_failed"
    if (result?.state === "complete" && await checkpoint("downloading")) {
      progress = "download_invalid"
      const media = await fetchOutput(provider, task, result.output).catch((error: unknown) => {
        if (error instanceof DownloadFailure) progress = error.reason
        return null
      })
      if (media?.retry) { pending = true; progress = media.retry }
      else if (media?.bytes && await checkpoint("storing")) {
        progress = "storage_unconfirmed"
        try { output = await storeMedia(env, media.bytes, media.mime, media.ext, task.id) }
        catch { /* PUT 可能已落盘。不二次写入或扣积分。 */ }
      }
    }
  }
  return mutate((s, ctx) => {
    const current = s.tasks.find(t => t.id === taskId && t.userId === ctx.user?.id)
    ensure(current, "任务不存在", 404)
    if (current.status !== "pending" || finishOverdue(s, ctx, current) || current.pollingAt !== task.pollingAt)
      return taskResult(current)
    delete current.pollingAt
    current.progress = progress
    if (pending) {
      current.predictionId = predictionId
      current.nextPollAt = ctx.now + (progress === "provider_running" ? 5_000 : 30_000)
    } else execute(s, { ...ctx, user: null }, "system.finish", output ?
      { taskId, success: true, output } : { taskId, success: false, error: "媒体生成未完成" })
    return taskResult(current)
  }, { taskId })
}

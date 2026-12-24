import { enabled } from "../product.ts"
import test from "node:test"
import assert from "node:assert/strict"
import { sqliteStore } from "../platform/local.ts"
import { signup } from "../platform/auth.ts"
import { maintain, write } from "../platform/db/select.ts"
import { snapshot } from "../platform/backup.ts"
import { downloadWork, runModel } from "./models.ts"
import type { Mutate } from "./types.ts"
import { enqueue, poll } from "./queue.ts"
import type { Task } from "../domain/model.ts"
import { signedPut } from "./storage.ts"
import { providers } from "./index.ts"
import { env, setup, user } from "./fixtures.ts"
import { execute } from "../domain/index.ts"

test("派发后回写中断不重复计费，维护按首次派发时间释放两类预占", { skip: !enabled("ai") || !enabled("billing") }, async t => {
  const db = await sqliteStore(":memory:", "production")
  t.after(() => db.close())
  const settings = { ...env, FAL_KEY: "test", KIE_API_KEY: "test", REPLICATE_API_TOKEN: "test", REPLICATE_IMAGE_VERSION: "v" }
  const start = Date.now()
  let now = start
  t.mock.method(Date, "now", () => now)
  const owner = await write(db, q => q.account(user.email, true), s => signup(s, settings, user.email, user.name, true))
  const context = () => ({ user: owner, users: [owner], sandbox: false, now, providers: providers(settings) })
  const mutate: Mutate = (fn, target) => write(db, q => q.provider(owner.id, target), s => fn(s.domain, context()))
  const create = async (provider: string) => {
    const kind = provider === "openai" ? "text" : "image"
    const { taskId } = await write(db, q => q.wallet(owner.id), s =>
      execute(s.domain, context(), "ai.create", { kind, prompt: "山" }) as { taskId: string })
    return { taskId, provider }
  }
  const fetch = t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) =>
    Response.json(options.method === "POST" ? {
      id: "job", request_id: "job", code: 200, data: { taskId: "job" }, choices: [{ message: { content: "结果" } }],
    } : { request_id: "job", status: "IN_PROGRESS" }))
  const interrupted = []
  for (const provider of ["fal", "kie", "replicate", "openai"]) {
    const task = await create(provider)
    interrupted.push(task)
    let writes = 0
    const crash: Mutate = async (fn, target) => {
      if (++writes === 2) throw Error("模拟回写中断")
      return mutate(fn, target)
    }
    await assert.rejects(runModel(settings, crash, task), /模拟回写中断/)
  }
  const queued = await create("fal")
  await runModel(settings, mutate, queued)
  const rows = (await snapshot(db)).tasks
  for (const task of interrupted) {
    const saved = rows.find(r => r.id === task.taskId)!
    assert.equal(saved.dispatched_at, start)
    assert.equal(saved.provider, task.provider)
    assert.equal(saved.prediction_id, null)
  }
  assert.equal(rows.find(r => r.id === queued.taskId)?.prediction_id, "job")
  now += 300_000 // 轮询租约已过，派发锁仍然有效。
  await maintain(db)
  for (const task of interrupted) {
    const retry = runModel(settings, mutate, task)
    if (task.provider === "openai") await assert.rejects(retry, /正在生成/)
    else assert.deepEqual(await retry, { taskId: task.taskId, status: "pending", pending: true })
  }
  assert.equal(fetch.mock.callCount(), 5)
  now++
  await Promise.all([maintain(db), maintain(db)])
  const after = await snapshot(db)
  assert.equal(after.tasks.filter(r => r.status === "failed").length, 4)
  assert.equal(after.credit_ledger.filter(r => r.type === "release").length, 4)
  assert.equal(after.credit_batches[0].remaining, 26)
  for (const task of interrupted) assert.deepEqual(await runModel(settings, mutate, task),
    { taskId: task.taskId, status: "failed", pending: false, error: "等待生成超时" })
  now = start + 3_600_000
  await maintain(db)
  assert.deepEqual(await runModel(settings, mutate, queued), { taskId: queued.taskId, status: "pending", pending: true })
  assert.equal(fetch.mock.callCount(), 6)
  assert.equal(fetch.mock.calls[5].arguments[1]?.method ?? "GET", "GET")
  now++
  await maintain(db)
  await maintain(db)
  const final = await snapshot(db)
  assert.equal(final.tasks.filter(r => r.status === "failed").length, 5)
  assert.equal(final.credit_ledger.filter(r => r.type === "release").length, 5)
  assert.equal(final.credit_batches[0].remaining, 30)
})

test("超时的首次领取和迟到的预测编号都不能延长预占", { skip: !enabled("ai") || !enabled("billing") }, async t => {
  const { run, send, ctx, mock, state } = setup(t, () => {
    ctx.now += 300_001
    return { request_id: "late" }
  }, false, { FAL_KEY: "test" })
  const task = () => ({ taskId: run("ai.create", { kind: "image", prompt: "山" }).taskId, provider: "fal" })
  const old = task()
  ctx.now += 3_600_001
  const timeout = async (input: typeof old) => assert.deepEqual(await (await send("ai/run", input)).json(),
    { taskId: input.taskId, status: "failed", pending: false, error: "等待生成超时" })
  await timeout(old)
  assert.equal(mock.mock.callCount(), 0)
  await timeout(task())
  assert.equal(mock.mock.callCount(), 1)
  assert.equal(state().balance, 30)
  assert.equal(state().reserved, 0)
  assert.ok(state().tasks.every(task => task.status === "failed"))
})

test("同步生成领取前和结果回写时超时均返回失败，只释放一次预占", { skip: !enabled("ai") || !enabled("billing") }, async t => {
  const { run, send, ctx, state, mock } = setup(t, () => {
    ctx.now += 300_001
    return { choices: [{ message: { content: "迟到的结果" } }] }
  })
  for (const expired of [true, false]) {
    const { taskId } = run("ai.create", { kind: "text", prompt: "标题" })
    if (expired) ctx.now += 3_600_001
    for (let i = 0; i < 2; i++) {
      const result = await (await send("ai/run", { taskId, provider: "openai" })).json()
      assert.deepEqual(result, { taskId, status: "failed", pending: false, error: "等待生成超时" })
    }
    assert.equal(state().balance, 30)
    assert.equal(state().reserved, 0)
    assert.equal(state().tasks[0].output, undefined)
    assert.equal(state().ledger.filter(v => v.sourceId === taskId && v.type === "release").length, 1)
  }
  assert.equal(mock.mock.callCount(), 1)
})

test("模型领取并发、密钥脱敏、失败恢复和图像持久化", { skip: !enabled("ai") || !enabled("billing") }, async t => {
  const { send, run, state, mock } = setup(t, (url, opts) => {
    if (url.includes("googleapis.com")) throw new Error("my-gemini")
    if (url.includes("images/generations")) return { data: [{ b64_json: "iVBORw0KGgo=" }] }
    if (url.startsWith("https://store.invalid/write/")) {
      assert.equal(opts.method, "PUT")
      return {}
    }
    assert.equal(url, "https://api.openai.com/v1/chat/completions")
    return { choices: [{ message: { content: "早上好" } }] }
  })
  const create = (kind = "text") => run("ai.create", { kind, prompt: "早" })
  const ask = (task: object, provider = "openai") => send("ai/run", { ...task, provider })
  const task = create()
  const answers = await Promise.allSettled([ask(task), ask(task)])
  assert.equal(answers.filter(a => a.status === "fulfilled").length, 1)
  assert.deepEqual(await (await ask(task)).json(), { taskId: task.taskId, status: "succeeded", pending: false })
  assert.equal(mock.mock.callCount(), 1)
  assert.equal(state().tasks[0].output, "早上好")
  const bad = create()
  assert.deepEqual(await (await ask(bad, "gemini")).json(),
    { taskId: bad.taskId, status: "failed", pending: false, error: "生成服务暂时不可用" })
  assert.equal(state().balance, 29)
  assert.ok(!JSON.stringify(state()).includes("my-gemini"))
  assert.equal(state().reserved, 0)
  await ask(create("image"))
  assert.match(state().tasks[0].output!, /^https:\/\/cdn\.invalid\/.+\.png$/)
  assert.equal(state().balance, 25)
})

test("R2 路径式 SigV4 签名和临时凭据", { skip: !enabled("ai") || !enabled("billing") }, async () => {
  const env = {
    S3_ENDPOINT: "https://example.r2.cloudflarestorage.com", S3_BUCKET: "tenon",
    S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret", S3_REGION: "auto", S3_PUBLIC_URL: "https://public.invalid",
  }
  const date = new Date("2026-09-01T01:02:03.000Z")
  const bytes = new TextEncoder().encode("hello")
  const signed = await signedPut(env, "test.png", "image/png", bytes, date)
  assert.equal(signed.target.href, env.S3_ENDPOINT + "/tenon/test.png")
  assert.match(signed.headers.authorization, /Signature=b79045ae6f6bfd8b57805c125789c6f133b7605b32fbba9b1c94137cd51cdf5f$/)
  const temp = await signedPut({ ...env, S3_SESSION_TOKEN: "token" }, "test.png", "image/png", bytes, date)
  assert.match(temp.headers.authorization, /x-amz-security-token/)
  assert.ok(!JSON.stringify(temp.headers).includes("secret"))
})

test("多轮对话仅传递该会话已完成消息，支持切换至 Gemini", { skip: !enabled("ai") || !enabled("billing") }, async t => {
  const captured: Record<string, unknown>[] = []
  const { run, send, state } = setup(t, (url, opts) => {
    captured.push(JSON.parse(String(opts.body)))
    if (url.includes("googleapis")) return { candidates: [{ content: { parts: [{ text: "收到" }] } }] }
    return { choices: [{ message: { content: "第一轮回复" } }] }
  })
  const { taskId, id } = run("ai.chat", { prompt: "标题" })
  await send("ai/run", { taskId, provider: "openai" })
  run("ai.chat", { prompt: "私人信息" })
  const next = run("ai.chat", { id, prompt: "继续" })
  await send("ai/run", { taskId: next.taskId, provider: "gemini" })
  assert.deepEqual(captured[1].contents, [
    { role: "user", parts: [{ text: "标题" }] },
    { role: "model", parts: [{ text: "第一轮回复" }] },
    { role: "user", parts: [{ text: "继续" }] },
  ])
  const chat = state().conversations[0]
  assert(chat.turns)
  assert.equal(chat.turns.at(-1)!.output, "收到")
})

test("异步生成轮询可恢复、上传仅一次、持久地址、拒绝外域下载和超时回退", { skip: !enabled("ai") || !enabled("billing") }, async t => {
  let launches = 0, checks = 0, downloads = 0, writes = 0, invalid = false
  const { run, send, ctx, state } = setup(t, (url, opts) => {
    if (url.endsWith("/predictions")) {
      launches++
      return { id: "prediction1", status: "starting" }
    }
    if (url.endsWith("/predictions/prediction1")) {
      if (++checks === 1) throw new Error("临时断网")
      return { id: "prediction1", status: "succeeded", output: invalid ?
        "https://example.invalid/x" : "https://media.replicate.delivery/output" }
    }
    if (url === "https://media.replicate.delivery/output") {
      assert.equal(opts.redirect, "error")
      assert.equal(new Headers(opts.headers).get("authorization"), null)
      return ++downloads === 1 ? new Response(null, { status: 503 }) : new Response("....ftypisom")
    }
    if (url.startsWith("https://s3.invalid/tenon/")) {
      assert.equal(opts.method, "PUT")
      assert.match(new Headers(opts.headers).get("authorization")!, /AWS4-HMAC-SHA256/)
      writes++
      return {}
    }
    throw Error("拒绝")
  }, false, {
    S3_ENDPOINT: "https://s3.invalid", S3_BUCKET: "tenon", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret",
    S3_REGION: "us-east-1", S3_PUBLIC_URL: "https://media.invalid", REPLICATE_API_TOKEN: "key", REPLICATE_VIDEO_VERSION: "v",
  })
  const create = () => run("ai.create", { kind: "video", prompt: "星河" })
  const poll = async (task: object) => (await send("ai/run", { ...task, provider: "replicate" })).json()
  const task = create()
  await Promise.all([poll(task), poll(task)])
  assert.equal(launches, 1)
  assert.equal((await poll(task)).pending, true)
  assert.deepEqual(await poll(task), { taskId: task.taskId, status: "pending", pending: true })
  assert.equal(downloads, 1)
  assert.equal(writes, 0)
  assert.equal(state().reserved, 10)
  await Promise.all([poll(task), poll(task)])
  await poll(task)
  assert.equal(launches, 1)
  assert.equal(downloads, 2)
  assert.equal(writes, 1)
  assert.equal(state().ledger.filter(v => v.sourceId === task.taskId && v.type === "consume").length, 1)
  assert.equal(state().balance, 20)
  assert.match(state().tasks[0].output!, /^https:\/\/media\.invalid\/.+\.mp4$/)
  invalid = true
  const bad = create()
  await poll(bad)
  assert.deepEqual(await poll(bad), { taskId: bad.taskId, status: "failed", pending: false, error: "媒体生成未完成" })
  assert.equal(state().balance, 20)
  const late = create()
  await poll(late)
  ctx.now += 3_600_100
  assert.deepEqual(await poll(late), { taskId: late.taskId, status: "failed", pending: false, error: "等待生成超时" })
  assert.equal(state().reserved, 0)
  assert.equal(state().balance, 20)
})

test("仅明确的媒体下载暂时故障可重查，且不延长任务期限", { skip: !enabled("ai") || !enabled("billing") }, async t => {
  let scenario = "", downloads = 0, writes = 0
  let deadline: AbortController
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    if (ms !== 30_000) return timeout(ms)
    deadline = new AbortController()
    return deadline.signal
  })
  const { run, send, state, ctx } = setup(t, (url, opts) => {
    if (url.endsWith("/predictions")) return { id: "saved", status: "starting" }
    if (url.endsWith("/predictions/saved")) return { id: "saved", status: "succeeded",
      output: "https://media.replicate.delivery/fixture" }
    if (url.startsWith("https://store.invalid/write/")) {
      writes++
      return new Response(null, { status: 503 })
    }
    assert.equal(url, "https://media.replicate.delivery/fixture")
    assert.equal(opts.redirect, "error")
    downloads++
    if (scenario === "fetch-timeout" || scenario === "read-timeout") {
      const fail = () => {
        deadline.abort(new DOMException("测试下载超时", "TimeoutError"))
        return deadline.signal.reason
      }
      if (scenario === "fetch-timeout") throw fail()
      return new Response(new ReadableStream({
        pull(controller) { controller.error(fail()) },
      }))
    }
    if (scenario === "unknown-fetch") throw new TypeError("fetch failed")
    if (scenario === "unknown-read") return new Response(new ReadableStream({
      pull(controller) { controller.error(new TypeError("read failed")) },
    }))
    if (/^\d+$/.test(scenario)) return new Response(null, { status: Number(scenario) })
    if (scenario === "oversized") return new Response("....ftypisom",
      { headers: { "content-length": String(24 * 1024 * 1024 + 1) } })
    return new Response(scenario === "wrong-type" ? "not media" : "....ftypisom")
  }, false, { REPLICATE_API_TOKEN: "test", REPLICATE_VIDEO_VERSION: "test" })
  for (scenario of ["408", "429", "599", "fetch-timeout", "read-timeout", "302", "404", "unknown-fetch",
    "unknown-read", "oversized", "wrong-type", "write-failed"]) {
    const { taskId } = run("ai.create", { kind: "video", prompt: "星河" })
    const ask = async () => (await send("ai/run", { taskId, provider: "replicate" })).json()
    const started = ctx.now
    const before = downloads
    await ask()
    const transient = ["408", "429", "599", "fetch-timeout", "read-timeout"].includes(scenario)
    assert.deepEqual(await ask(), transient ? { taskId, status: "pending", pending: true } :
      { taskId, status: "failed", pending: false, error: "媒体生成未完成" }, scenario)
    const reasons: Record<string,string> = {
      '408':'download_timeout', '429':'download_throttled', '599':'download_unavailable',
      'fetch-timeout':'download_timeout', 'read-timeout':'download_timeout',
      '302':'download_rejected', '404':'download_rejected', 'unknown-fetch':'download_unconfirmed',
      'unknown-read':'download_unconfirmed', oversized:'download_oversized', 'wrong-type':'download_format',
      'write-failed':'storage_unconfirmed',
    }
    assert.equal(state().tasks.find(t => t.id === taskId)?.progress, reasons[scenario], scenario)
    ctx.now = started + 3_600_001
    assert.deepEqual(await ask(), { taskId, status: "failed", pending: false,
      error: transient ? "等待生成超时" : "媒体生成未完成" }, scenario)
    assert.equal(downloads, before + 1)
    assert.equal(state().reserved, 0)
    assert.equal(state().balance, 30)
    assert.equal(state().ledger.filter(v => v.sourceId === taskId && v.type === "release").length, 1)
  }
  assert.equal(writes, 1)
})

test("OpenRouter 使用 OpenAI 兼容聊天接口并禁用不兼容的图片端点", { skip: !enabled("ai") || !enabled("billing") }, async t => {
  const extra = { OPENAI_BASE_URL: "https://openrouter.ai/api/v1", OPENAI_MODEL: "openai/gpt-4o-mini" }
  const { run, send, state } = setup(t, (url, opts) => {
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions")
    const body = JSON.parse(String(opts.body))
    assert.equal(body.model, extra.OPENAI_MODEL)
    assert.equal(body.max_tokens, 4096)
    assert.equal(opts.redirect, "error")
    return { choices: [{ message: { content: "已生成" } }] }
  }, false, extra)
  const { taskId } = run("ai.chat", { prompt: "你好" })
  await send("ai/run", { taskId, provider: "openai" })
  const chat = state().conversations[0]
  assert(chat.turns)
  assert.equal(chat.turns[0].output, "已生成")
  assert.throws(() => run("ai.create", { kind: "image", prompt: "图像" }))
})

for (const provider of ["fal", "kie"]) {
  test(provider + " 异步图片提交、轮询、重试与文件持久化", { skip: !enabled("ai") || !enabled("billing") }, async t => {
    const fal = provider === "fal"
    const endpoint = fal ? "https://queue.fal.run/fal-ai/flux" : "https://api.kie.ai/api/v1/jobs"
    const statusURL = endpoint + (fal ? "/requests/job123/status" : "/recordInfo?taskId=job123")
    const cdn = fal ? "https://v3b.fal.media/files/b/fixture.png" : "https://tempfile.aiquickdraw.com/as/fixture.png"
    const calls: string[] = []
    let polls = 0
    const { run, send, state } = setup(t, (url, opts) => {
      calls.push(url)
      assert.equal(opts.redirect, "error")
      const auth = new Headers(opts.headers).get("authorization")
      if (url === cdn) {
        assert.equal(auth, null)
        return new Response(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]))
      }
      if (url.startsWith("https://store.invalid/write/")) {
        assert.equal(auth, "Bearer write")
        assert.equal(opts.method, "PUT")
        return {}
      }
      assert.equal(auth, fal ? "Key fal-key" : "Bearer kie-key")
      if (url === endpoint + (fal ? "/schnell" : "/createTask")) {
        const body = JSON.parse(String(opts.body))
        if (fal) {
          assert.equal(body.image_size, "portrait_4_3")
          assert.equal(body.enable_safety_checker, true)
          return { request_id: "job123", response_url: "https://ignore.invalid/secret" }
        }
        assert.equal(body.model, "google/nano-banana")
        assert.equal(body.input.aspect_ratio, "3:4")
        return { code: 200, data: { taskId: "job123" } }
      }
      if (fal && url === endpoint + "/requests/job123") return { images: [{ url: cdn }] }
      assert.equal(url, statusURL)
      if (++polls === 1) return new Response(null, { status: 503 })
      if (fal) return { request_id: "job123", status: polls === 2 ? "IN_PROGRESS" : "COMPLETED" }
      return { code: 200, data: { taskId: "job123", state: polls === 2 ? "generating" : "success",
        resultJson: JSON.stringify({ resultUrls: [cdn] }) } }
    }, false, { FAL_KEY: "fal-key", KIE_API_KEY: "kie-key", OPENAI_API_KEY: undefined })
    const { taskId } = run("ai.create", { prompt: "森林", kind: "image", style: "alpine:3:4" })
    const ask = async () => (await send("ai/run", { taskId, provider })).json()
    await Promise.all([ask(), ask()])
    assert.equal(calls.length, 1)
    assert.equal(state().reserved, 4)
    await assert.rejects(send("ai/run", { taskId, provider: fal ? "kie" : "fal" }), /绑定/)
    assert.equal((await ask()).pending, true)
    assert.equal((await ask()).pending, true)
    await Promise.all([ask(), ask()])
    await ask()
    assert.equal(polls, 3)
    assert.equal(calls.filter(u => u === cdn).length, 1)
    assert.equal(calls.filter(u => u.startsWith("https://store.invalid/")).length, 1)
    assert.match(state().tasks[0].output!, /^https:\/\/cdn\.invalid\/.+\.png$/)
    assert.equal(state().reserved, 0)
    assert.equal(state().balance, 26)
    assert.ok(!JSON.stringify(state()).includes("job123"))
  })

  test(provider + " 上游拒绝、错误任务与不可信结果地址均释放预占", { skip: !enabled("ai") || !enabled("billing") }, async t => {
    const fal = provider === "fal"
    let scenario = "", downloads = 0
    const { run, send, state } = setup(t, (url, opts) => {
      if (opts.method === "POST") {
        if (scenario === "rejected") return new Response("provider-secret", { status: 400 })
        return fal ? { request_id: "x" } : { code: 200, data: { taskId: "x" } }
      }
      const id = scenario === "mismatch" ? "y" : "x"
      const failure = scenario === "failed"
      if (url.endsWith("/status")) return { request_id: id, status: "COMPLETED", error: failure ? "provider-secret" : null }
      if (url.endsWith("/requests/x")) return { images: [{ url: scenario }] }
      if (url.endsWith("recordInfo?taskId=x")) return { code: 200, data: { taskId: id,
        state: failure ? "fail" : "success", resultJson: JSON.stringify({ resultUrls: [scenario] }) } }
      downloads++
      throw new Error("不应访问外域")
    }, false, { FAL_KEY: "fal-key", KIE_API_KEY: "kie-key" })
    const host = fal ? "v3b.fal.media" : "tempfile.aiquickdraw.com"
    for (scenario of ["rejected", "failed", "mismatch", "https://" + host + ".example.org/image.png",
      "https://" + host + ":8080/file.png", "https://user@" + host + "/file.png", "http://" + host + "/file.png"]) {
      const task = run("ai.create", { kind: "image", prompt: "松树" })
      const ask = () => send("ai/run", { ...task, provider })
      if (scenario !== "rejected") await ask()
      assert.deepEqual(await (await ask()).json(),
        { taskId: task.taskId, status: "failed", pending: false, error: "媒体生成未完成" })
      assert.equal(state().tasks[0].status, "failed")
      assert.equal(state().balance, 30)
      assert.equal(state().reserved, 0)
    }
    assert.equal(downloads, 0)
    assert.ok(!JSON.stringify(state()).includes("provider-secret"))
  })
}

test("Pinned queue routes survive config changes; Replicate receives visual style and ratio", {skip:!enabled('ai')}, async t => {
  const task={kind:'image',prompt:'lake',style:'ink:4:3'} as Task
  const env={FAL_IMAGE_MODEL:'team/image/pro',KIE_IMAGE_MODEL:'team/generator',REPLICATE_IMAGE_VERSION:'v'}
  const calls:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:string, init:RequestInit)=>{
    calls.push(url)
    if(init.method==='POST'){
      if(url.includes('replicate.com')){assert.deepEqual(JSON.parse(String(init.body)).input,{prompt:'lake\nStyle: ink',aspect_ratio:'4:3'});return Response.json({id:'r1'})}
      if(url.includes('kie.ai')){assert.equal(JSON.parse(String(init.body)).model,'team/generator');return Response.json({code:200,data:{taskId:'k1'}})}
      return Response.json({request_id:'f1'})
    }
    return Response.json(url.includes('kie.ai')?{code:200,data:{taskId:'k1',model:'team/generator',state:'waiting'}}:{request_id:'f1',status:'IN_QUEUE'})
  })
  for(const provider of ['fal','kie'] as const){
    const id=await enqueue(provider,env,task);assert.equal((await poll(provider,{},id)).state,'pending')
  }
  await enqueue('replicate',env,task)
  assert.equal(calls[0],'https://queue.fal.run/team/image/pro')
  assert.equal(calls[1],'https://queue.fal.run/team/image/requests/f1/status')
  await assert.rejects(enqueue('fal',{FAL_IMAGE_MODEL:'https://other.invalid'},task));assert.equal(calls.length,5)
})

test("作品下载仅向已配置的存储对象读取，无中转凭据，拒绝重定向与过大内容", {skip:!enabled('ai')}, async t=>{
  const base='https://library.example/assets', name=crypto.randomUUID()+'.png', target=base+'/'+name
  const task={id:'mine',kind:'image',status:'succeeded',output:target} as Task
  const env={IMAGE_PUBLIC_URL:base}
  let large=false
  const get=t.mock.method(globalThis,'fetch',async (url:URL,opts:RequestInit)=>{
    assert.equal(url.href,target);assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');assert.equal(opts.headers,undefined)
    return new Response(Uint8Array.of(137,80,78,71,13,10,26,10),{headers:large?{'content-length':'90000000'}:{}})
  })
  for(const output of ['https://other.example/'+name,base+'/nested/'+name,target+'?x=1',target+'#x'])
    await assert.rejects(downloadWork(env,{...task,output}))
  assert.equal(get.mock.callCount(),0)
  const file=await downloadWork(env,task);assert.equal(file.headers.get('content-disposition'),'attachment; filename="mine.png"');assert.equal((await file.arrayBuffer()).byteLength,8)
  large=true;await assert.rejects(downloadWork(env,task))
})

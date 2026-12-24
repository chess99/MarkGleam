import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from 'drizzle-orm'
import { enabled } from '../product.ts'
import { dataEvents, streamAnswer } from '../providers/chat-stream.ts'
import { fixture, other } from './fixtures.ts'
const enc = new TextEncoder(), opt = {skip: !enabled('ai')}
const env = {OPENAI_API_KEY:'fixture-only',OPENAI_CHAT_MODELS:'text-small,text-large'}
const chunk = (data:unknown) => enc.encode('data: ' + (typeof data === 'string' ? data : JSON.stringify(data)) + '\r\n\r\n')
const delta = (text:string) => ({choices:[{index:0,delta:{content:text},finish_reason:null}]})
const end = {choices:[{index:0,delta:{},finish_reason:'stop'}]}

test('对话流按 UTF-8 和 SSE 帧切分；Gemini 不透传内部思考，拒绝缺终帧或被截短的结果',opt,async t => {
  const bytes = enc.encode(': ping\r\ndata: 你\rdata: hello\n\n')
  const source = new ReadableStream<Uint8Array>({start(c){for (const byte of bytes)c.enqueue(new Uint8Array([byte]));c.close()}})
  const frames=[]; for await(const f of dataEvents(source)) frames.push(f)
  assert.deepEqual(frames,['你\nhello'])
  const result = async (name:string, wire:unknown[]) => {
    const mock = t.mock.method(globalThis,'fetch',async (url:string, init:RequestInit) => {
      assert.equal(init.method,'POST')
      if (name.startsWith('gemini')) assert.match(url,/gemini-x:streamGenerateContent\?alt=sse$/)
      return new Response(new ReadableStream({start(c){for(const data of wire)c.enqueue(chunk(data));c.close()}}),{headers:{'content-type':'text/event-stream'}})
    })
    try {
      let out=''; for await(const s of streamAnswer({...env,GEMINI_MODEL:'gemini-x',GEMINI_API_KEY:'fixture-only'},name,[],new AbortController().signal))out+=s
      return out
    } finally {mock.mock.restore()}
  }
  assert.equal(await result('gemini:gemini-x',[{candidates:[{content:{parts:[{thought:true,text:'private'},{text:'可见'}]},finishReason:'STOP'}]}]),'可见')
  await assert.rejects(result('openai:text-small',[delta('partial'),end]))
  await assert.rejects(result('openai:text-small',[delta('partial'),{choices:[{finish_reason:'length'}]},'[DONE]']))
})

test('流式对话：预占回执丢失与重复连接仅生成一次；断开后按同一任务恢复，失败或失联超时只释放一次',opt,async t => {
  const {db,execute,register} = await fixture(env);t.after(()=>db.close())
  const {headers} = await register(), stranger = await register(other)
  const post = async (name:string,data:object,extra={}) => execute(name,data,{...headers,...extra})
  const state = async () => (await (await execute('state',undefined,headers)).json()).data
  const start = await state()
  const savedKey = {'idempotency-key':crypto.randomUUID()}
  const payload = {prompt:'你好',model:'openai:text-large'}
  assert.equal((await post('actions/ai.chat',{...payload,model:'openai:not-allowed'})).status,400)
  const made = await post('actions/ai.chat',payload,savedKey)
  assert.equal(made.status,200,await made.clone().text())
  const turn = await made.json()
  const repeated = await (await post('actions/ai.chat',payload,savedKey)).json()
  assert.deepEqual(turn,repeated)
  assert.equal((await state()).reserved,start.reserved+1)
  const request = {taskId:turn.taskId}
  assert.equal((await execute('ai/stream',request,stranger.headers)).status,404)
  assert.equal((await execute('ai/stream',request)).status,401)
  assert.equal((await post('ai/stream',request,{authorization:'Bearer fixture'})).status,403)
  assert.equal((await post('ai/stream',request,{origin:'https://other.invalid'})).status,403)
  assert.equal((await post('ai/run',{...request,provider:'openai'})).status,409)
  let release!:()=>void, posts=0, broken=false
  const gate = new Promise<void>(resolve=>{release=resolve})
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit) => {
    assert.equal(url,'https://api.openai.com/v1/chat/completions')
    assert.equal(init.method,'POST')
    const body=JSON.parse(String(init.body));assert.equal(body.model,'text-large');assert.equal(body.stream,true)
    posts++
    return new Response(new ReadableStream({async start(c) {
      c.enqueue(chunk(delta('第一段')));await gate
      if (!broken) {c.enqueue(chunk(delta('。\n\n**第二段**')));c.enqueue(chunk(end));c.enqueue(chunk('[DONE]'))}
      c.close()
    }}),{headers:{'content-type':'text/event-stream; charset=utf-8'}})
  })
  const [first,second] = await Promise.all([post('ai/stream',request),post('ai/stream',request)])
  assert.equal(first.status,200);assert.equal(second.status,200)
  const reader = first.body!.getReader(), decoder = new TextDecoder()
  let wire=''
  for(let n=0;n<8&&!wire.includes('第一段');n++) wire += decoder.decode((await reader.read()).value)
  assert.match(wire,/event: snapshot/);assert.match(wire,/第一段/)
  await reader.cancel();await second.body!.cancel()
  assert.equal((await state()).reserved,1)
  const resumed=await post('ai/stream',request,{'last-event-id':'pending-3'})
  release()
  const final=await resumed.text()
  assert.match(final,/"status":"succeeded"/);assert.match(final,/第二段/);assert.equal(posts,1)
  const folded=await state()
  assert.equal(folded.balance,start.balance-1);assert.equal(folded.reserved,0)
  const stored=await db.unit(tx=>tx.rows(sql`SELECT chat_model,chat_draft,output FROM tasks WHERE id=${turn.taskId}`))
  assert.equal(stored[0].chat_model,payload.model);assert.equal(stored[0].chat_draft,null)
  assert.match(String(stored[0].output), /第二段/)
  assert.equal((await (await post('actions/my.conversation',{id:turn.id})).json()).turns[0].chatModel,payload.model)
  assert.match(await (await post('ai/stream',request)).text(),/"status":"succeeded"/);assert.equal(posts,1)

  broken=true
  const bad=await (await post('actions/ai.chat',{...payload,id:turn.id})).json()
  assert.match(await (await post('ai/stream',{taskId:bad.taskId})).text(),/"status":"failed"/)
  assert.equal(posts,2);assert.equal((await state()).balance,folded.balance)
  assert.equal((await db.unit(tx=>tx.rows(sql`SELECT progress FROM tasks WHERE id=${bad.taskId}`)))[0].progress,'stream_interrupted')
  const stranded=await (await post('actions/ai.chat',payload)).json()
  await db.atomic([{query:sql`UPDATE tasks SET dispatched_at=${Date.now()-400000},progress='streaming',chat_draft='incomplete' WHERE id=${stranded.taskId}`,expected:1}])
  assert.match(await (await post('ai/stream',{taskId:stranded.taskId})).text(),/"status":"failed"/)
  assert.equal(posts,2);assert.equal((await state()).balance,folded.balance)
  const counts=await db.unit(tx=>tx.rows(sql`SELECT type,COUNT(*) AS n FROM credit_ledger WHERE source_id IN (${turn.taskId},${bad.taskId},${stranded.taskId}) GROUP BY type`))
  assert.deepEqual(Object.fromEntries(counts.map(r=>[r.type,Number(r.n)])),{consume:1,release:2,reserve:3})
})

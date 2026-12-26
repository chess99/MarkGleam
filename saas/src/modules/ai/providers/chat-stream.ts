import { ensure, https } from '../../../providers/http.ts'
import { chatModels, isOpenRouter } from '../config.ts'
import type { ProviderEnv } from '../../../providers/types.ts'

type Message = { role: string; content: string }
const wireBudget = 2 * 1024 * 1024

/** WHATWG event-stream framing. Decodes UTF-8 across wire chunks and handles CR, LF, and CRLF. */
export async function* dataEvents(body: ReadableStream<Uint8Array>, budget = wireBudget): AsyncGenerator<string> {
  const reader = body.getReader(), decode = new TextDecoder('utf-8', { fatal: true })
  let line = '', fields: string[] = [], eventSize = 0, total = 0, afterCR = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) { decode.decode(); break } // An unfinished frame is never authoritative.
      total += value.byteLength
      ensure(total <= budget)
      const text = decode.decode(value, { stream: true })
      for (const char of text) {
        if (afterCR && char === '\n') { afterCR = false; continue }
        afterCR = char === '\r'
        if (!afterCR && char !== '\n') { line += char; ensure(line.length <= 96_000); continue }
        if (!line) {
          if (fields.length) yield fields.join('\n')
          fields = []; eventSize = 0
        } else if (line === 'data' || line.startsWith('data:')) {
          const data = line.slice(5).replace(/^ /, '')
          eventSize += data.length + 1
          ensure(eventSize <= 96_000)
          fields.push(data)
        }
        line = ''
      }
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}

/** Returns normally only after the upstream confirms a usable final answer. Never retries a POST. */
export async function* streamAnswer(env: ProviderEnv, choice: string, messages: Message[], signal: AbortSignal) {
  ensure(chatModels(env).includes(choice), '对话模型未启用', 409)
  const gemini = choice.startsWith('gemini:'), model = choice.slice(choice.indexOf(':') + 1)
  const url = gemini
    ? 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse'
    : https(env.OPENAI_BASE_URL || 'https://api.openai.com/v1').href.replace(/\/$/, '') + '/chat/completions'
  const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' })
  if (gemini) headers.set('x-goog-api-key', env.GEMINI_API_KEY!)
  else headers.set('Authorization', 'Bearer ' + env.OPENAI_API_KEY)
  const body = gemini
    ? { contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })), generationConfig: { maxOutputTokens: 4096 } }
    : { model, messages, stream: true, ...(isOpenRouter(env) ? { max_tokens: 4096 } : { max_completion_tokens: 4096 }) }
  const res = await fetch(url, { method: 'POST', signal, redirect: 'error', headers, body: JSON.stringify(body) })
  if (!res.ok || res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'text/event-stream' || !res.body) {
    await res.body?.cancel().catch(() => {})
    throw new Error('upstream unavailable')
  }
  let finished = false
  for await (const data of dataEvents(res.body)) {
    if (!gemini && data === '[DONE]') { ensure(finished); return }
    const frame = JSON.parse(data)
    ensure(frame && !frame.error)
    if (gemini) {
      const first = frame.candidates?.find((item: {index?:number}) => !item.index)
      if (!first) continue
      for (const part of first.content?.parts ?? []) {
        if (part.thought !== true && typeof part.text === 'string') { ensure(!finished); yield part.text }
      }
      if (first.finishReason) { ensure(first.finishReason === 'STOP'); finished = true }
    } else {
      const first = frame.choices?.find((item: {index?:number}) => !item.index)
      if (!first) continue
      ensure(!first.delta?.refusal && !first.delta?.tool_calls)
      if (typeof first.delta?.content === 'string' && first.delta.content) { ensure(!finished); yield first.delta.content }
      if (first.finish_reason) { ensure(first.finish_reason === 'stop'); finished = true }
    }
  }
  ensure(gemini && finished) // OpenAI-compatible streams require both stop and [DONE].
}

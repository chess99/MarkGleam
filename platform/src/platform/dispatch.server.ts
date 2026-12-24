import { requestOrigin, sandbox } from './model.ts'
import { requestLanguage, errorText } from './request-locale.ts'
import { imageLimit } from './media-files.ts'
import { runtime } from './runtime.server.ts'

export async function dispatch(request: Request) {
  const { settings, handle, address } = await runtime(request)
  const url = new URL(request.url)
  if (sandbox(settings) && !['127.0.0.1','localhost','[::1]'].includes(url.hostname))
    return Response.json({error:errorText('沙盒仅支持本机访问',requestLanguage(request),403)},{status:403})
  const origin = requestOrigin(settings, url)
  const isImageUpload = request.method === 'POST' &&
    ['image/png','image/webp','image/jpeg'].includes(request.headers.get('content-type')?.split(';')[0] ?? '') &&
    /^\/api\/(?:account\/avatar|editorial\/[\w-]{1,80}\/images|tickets\/[\w-]{1,80}\/attachments)$/.test(url.pathname)
  const maxBytes = isImageUpload ? imageLimit : 256 * 1024
  let body: ArrayBuffer | undefined
  if (request.body) {
    const reader = request.body.getReader(), chunks: Uint8Array<ArrayBuffer>[] = []
    let length = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) {
        void reader.cancel()
        return Response.json({ error: errorText('请求体过大',requestLanguage(request),413) }, { status: 413 })
      }
      chunks.push(new Uint8Array(value))
    }
    body = await new Blob(chunks).arrayBuffer()
  }
  return handle(new Request(origin + url.pathname + url.search, { method:request.method, headers:request.headers, body }), address)
}

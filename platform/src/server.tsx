import { renderToReadableStream } from 'react-dom/server'
import { createServerEntry, createStartHandler, StartServer } from '@tanstack/react-start/server'
import { createSsrStreamResponse, getSsrStatus, transformReadableStreamWithRouter } from '@tanstack/react-router/ssr/server'
import { landing } from './platform/acquisition.ts'
import { runtime, requestScope } from './platform/runtime.server.ts'
import type { RouteData } from './ssr.ts'

const fetch = createStartHandler(async ({ request, router, responseHeaders }) => {
  const page = router.state.matches.at(-1)?.loaderData as RouteData | undefined
  if (page && !page.missing) {
    const touch=await landing(request,async ()=>(await runtime(request)).store)
    if (touch?.redirect) return touch.redirect
    for (const value of touch?.headers.getSetCookie() ?? []) responseHeaders.append('set-cookie',value)
    responseHeaders.set('cache-control','private, no-store')
    responseHeaders.set('referrer-policy','no-referrer')
  }
  const stream = await renderToReadableStream(<StartServer router={router} />, {
    progressiveChunkSize: Number.POSITIVE_INFINITY,
    signal: request.signal, nonce: router.options.ssr?.nonce,
  })
  // 等待懒加载视图和 Markdown 就绪，避免无脚本浏览器只能看见 Suspense 占位。
  await stream.allReady
  const body = transformReadableStreamWithRouter(router, stream, { signal: request.signal })
  return createSsrStreamResponse(router, new Response(body, {
    status: page?.missing ? 404 : getSsrStatus(router), headers: responseHeaders,
  }))
})

export default createServerEntry({ fetch: (request, options) => requestScope(request, () => fetch(request, options)) })

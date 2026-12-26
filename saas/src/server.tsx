import { editorPage } from './platform/editor.server.ts'
import { renderToReadableStream } from 'react-dom/server'
import { createServerEntry, createStartHandler, StartServer } from '@tanstack/react-start/server'
import {
  createSsrStreamResponse,
  getSsrStatus,
  transformReadableStreamWithRouter,
} from '@tanstack/react-router/ssr/server'
import { pageCache } from './platform/page.ts'
import { landing } from './platform/acquisition.ts'
import { runtime, requestScope, shareHtml } from './platform/runtime.server.ts'
import type { RouteData } from './ssr.ts'

const fetch = createStartHandler(async ({ request, router, responseHeaders }) => {
  const page = router.state.matches.at(-1)?.loaderData as RouteData | undefined
  if (page && !page.missing) {
    const incoming = new URL(request.url)
    const visitor = incoming.origin === page.info.origin ? request : new Request(
      page.info.origin + incoming.pathname + incoming.search,
      { method: request.method, headers: request.headers, signal: request.signal },
    )
    const touch = await landing(visitor, async () => (await runtime(request)).store)
    if (touch?.redirect) return touch.redirect
    for (const value of touch?.headers.getSetCookie() ?? []) responseHeaders.append('set-cookie', value)
    responseHeaders.set('referrer-policy', 'no-referrer')
  }
  pageCache(
    request,
    responseHeaders,
    !!page && !page.missing && page.info.publicPage && !page.state.user && !page.choices,
    shareHtml(request),
  )
  // Resolve the route chunk before opening the shell. Public content remains visible
  // without JavaScript while nested, nonessential Suspense boundaries can still stream.
  await Promise.all(router.state.matches.map((match) => router.loadRouteChunk(router.routesById[match.routeId])))
  const stream = await renderToReadableStream(<StartServer router={router} />, {
    // Match Start's renderer: a long, already resolved route must stay in the
    // document instead of a hidden fragment requiring a reveal script.
    progressiveChunkSize: Number.POSITIVE_INFINITY,
    signal: request.signal,
    nonce: router.options.ssr?.nonce,
  })
  const body = transformReadableStreamWithRouter(router, stream, { signal: request.signal })
  return createSsrStreamResponse(
    router,
    new Response(body, {
      status: page?.missing ? 404 : getSsrStatus(router),
      headers: responseHeaders,
    }),
  )
})

export default createServerEntry({ fetch: (request, options) => requestScope(request, async () => await editorPage(request) ?? fetch(request, options)) })

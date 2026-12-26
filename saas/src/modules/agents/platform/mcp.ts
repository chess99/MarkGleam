import { readPresentation } from '../../../platform/site-presentation.ts'
import { configuredOrigin } from '../../../contracts/site-origin.ts'
import { requestLanguage, errorText } from '../../../platform/request-locale.ts'
import { read } from '../../../platform/db/select.ts'
import { action, identify, permitted } from '../../../platform/actions.ts'
import { type Input, type Settings } from '../../../platform/model.ts'
import { HttpError, type RelationalDb } from '../../../platform/storage.ts'

export async function mcp(store: RelationalDb, env: Settings, req: Request, input: Input) {
  const actor = await identify(req, true)
  // Authenticate the request before SDK handshake/discovery. A business call rechecks
  // this credential again inside action(), including at the transaction boundary.
  const state = await read(store, q => q.identity(actor), {workspaces: []})
  const {user, agent} = actor(state)
  const operations = permitted(state, user, agent)
  const list = async () => operations
  const {createMcpHandler, isLegacyRequest, WebStandardStreamableHTTPServerTransport} = await import('@modelcontextprotocol/server')
  const {operationServer} = await import('./mcp-server.mjs')
  const siteName = (await readPresentation(store)).brand
  const origin = configuredOrigin(env) || new URL(req.url).origin
  const language = requestLanguage(req)
  const factory = () => operationServer({
    list, siteName, origin, displayError: (text: string) => errorText(text,language),
    call: async (name: string, args: Input, meta: {preview: boolean; key?: unknown}) => {
      try {
        const headerKey = req.headers.get('idempotency-key')
        if (headerKey !== null && meta.key !== undefined && meta.key !== headerKey)
          return {error:errorText('Conflicting idempotency keys.',language,409)}
        const value = await action(store, env, req, name, args,
          headerKey ?? meta.key, req.headers.get('x-preview') === 'true' || meta.preview)
        return {value}
      } catch (error) {
        if (!(error instanceof HttpError)) return {error:errorText('Service unavailable.',language,503)}
        return {error: errorText(error.message,language,error.status)}
      }
    },
  })
  if (await isLegacyRequest(req, input)) {
    const transport = new WebStandardStreamableHTTPServerTransport({sessionIdGenerator: undefined, enableJsonResponse: true})
    const server = factory()
    await server.connect(transport)
    try { return await transport.handleRequest(req, {parsedBody: input}) }
    finally { await server.close() }
  }
  return createMcpHandler(factory, {legacy:'reject', maxRequestBodySize:262144}).fetch(req, {parsedBody: input})
}

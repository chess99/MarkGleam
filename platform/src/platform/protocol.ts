import { configuredOrigin } from '../contracts/site-origin.ts'
import { requestLanguage, errorText } from './request-locale.ts'
import { read } from './db/select.ts'
import { enabled, product } from '../product.ts'
import { available } from './features.ts'
import { operations } from '../domain/index.ts'
import { action, identify, permitted } from './actions.ts'
import { type Input, type Settings } from './model.ts'
import { HttpError, type RelationalDb } from './storage.ts'

export function openapi() {
  const paths = Object.fromEntries(operations.filter(v => available(v.name) && v.role !== 'system').map(v => [
    '/api/actions/' + v.name, {
      post: {
        operationId: v.name, summary: v.description, 'x-role': v.role, 'x-requires-approval': !!v.approval,
        parameters: [
          { name: 'Idempotency-Key', in: 'header', required: v.write, schema: { type: 'string', minLength: 1, maxLength: 128 } },
          { name: 'X-Preview', in: 'header', schema: { type: 'boolean' } },
        ],
        requestBody: { required: true, content: { 'application/json': { schema: v.schema } } },
        responses: { '200': { description: '执行结果或审批单' }, default: { description: '错误' } },
      }
    }
  ]))
  return Response.json({
    openapi: '3.1.0', info: { title: product.brand, version: '0.3.1' }, paths,
    // @module agents
    ...(enabled('agents') && {
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } }, security: [{ bearer: [] }],
    }),
    // @end
  })
}

// @module agents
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
  const {readPresentation} = await import('./site-presentation.ts')
  const siteName = (await readPresentation(store)).brand
  const origin = configuredOrigin(env) || new URL(req.url).origin
  const factory = () => operationServer({
    list, siteName, origin,
    call: async (name: string, args: Input, meta: {preview: boolean; key?: unknown}) => {
      try {
        const headerKey = req.headers.get('idempotency-key')
        if (headerKey !== null && meta.key !== undefined && meta.key !== headerKey)
          return {error:'Conflicting idempotency keys.'}
        const value = await action(store, env, req, name, args,
          headerKey ?? meta.key, req.headers.get('x-preview') === 'true' || meta.preview)
        return {value}
      } catch (error) {
        if (!(error instanceof HttpError)) return {error:'Service unavailable.'}
        return {error: errorText(error.message,requestLanguage(req),error.status)}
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
// @end

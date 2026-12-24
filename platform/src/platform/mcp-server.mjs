import { Server } from '@modelcontextprotocol/server'

import { skill, skillUri } from './mcp-guide.mjs'

/** Both transports use the official SDK for negotiation and request validation. The app's
 * own operation validator and transactional authorization remain authoritative on every call. */
function toolDefinition(v) {
  const controls = {
    idempotencyKey: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[!-~]+$', description: 'One unique key per write; reuse only when retrying identical arguments.' },
    preview: { type: 'boolean', description: 'Preview only; do not persist changes or create an approval.' },
  }
  const inputSchema = v.write ? {
    ...v.schema, properties: { ...v.schema.properties, ...controls },
    required: [...v.schema.required, 'idempotencyKey'],
  } : v.schema
  return { name: v.name, description: v.description, inputSchema, annotations: {
    readOnlyHint: !v.write, destructiveHint: !!v.approval || (v.role === 'admin' && v.write),
    idempotentHint: true, openWorldHint: v.write,
  } }
}

const failure = text => ({ isError: true, content: [{ type: 'text', text }] })

export function operationServer({ list, call, siteName, origin }) {
  const server = new Server({ name: 'tenonbox', version: '0.3.1' }, {
    capabilities: { tools: {}, resources: {} },
    instructions: `Site: ${JSON.stringify(siteName)}. Origin: ${origin}. Read tenonbox://guides/agent before submitting a write. A pending request needs human approval.`,
  })
  server.setRequestHandler('tools/list', async () => ({
    tools: (await list()).map(toolDefinition).sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  }))
  server.setRequestHandler('tools/call', async ({ params }) => {
    const { name, arguments: input = {}, _meta: meta = {} } = params
    // Check current discovery, not the tool list from initialization. Do not route arbitrary
    // names (especially account, role or approval management) into platform actions.
    const op = (await list()).find(v => v.name === name)
    if (!op) {
      return { isError: true, content: [{ type: 'text', text: 'Operation unavailable for this credential.' }] }
    }
    let args = input, key = meta.idempotencyKey, preview = meta.preview === true
    if (op.write) {
      const { idempotencyKey, preview: flag, ...payload } = input
      if (flag !== undefined && typeof flag !== 'boolean') return failure('preview must be a boolean.')
      if (meta.preview !== undefined && typeof meta.preview !== 'boolean') return failure('Invalid preview metadata.')
      if (idempotencyKey !== undefined && key !== undefined && key !== idempotencyKey) return failure('Conflicting idempotency keys.')
      if (idempotencyKey !== undefined) key = idempotencyKey
      if (key !== undefined && (typeof key !== 'string' || !/^[!-~]{1,128}$/.test(key))) return failure('Invalid idempotency key.')
      preview ||= flag === true
      args = payload
    }
    const result = await call(name, args, { preview, key })
    if (result.error) return { isError: true, content: [{ type: 'text', text: result.error }] }
    return { content: [{ type: 'text', text: JSON.stringify(result.value) }], ...(result.value && typeof result.value === 'object' && !Array.isArray(result.value) && {structuredContent: result.value}) }
  })
  server.setRequestHandler('resources/list', async () => ({ resources: [
    { name: 'TenonBox agent guide', uri: skillUri, mimeType: 'text/markdown', description: 'Permissions, preview, idempotency and approval.' },
  ] }))
  server.setRequestHandler('resources/read', async ({params}) => {
    if (params.uri !== skillUri) throw new Error('Unknown resource')
    return { contents: [{uri: skillUri, mimeType: 'text/markdown', text: skill}] }
  })
  return server
}

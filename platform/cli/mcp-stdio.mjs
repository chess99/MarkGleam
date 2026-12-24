#!/usr/bin/env node
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { operationServer } from '../src/platform/mcp-server.mjs'

async function main() {
  const raw = process.env.TENONBOX_SITE
  const token = process.env.TENONBOX_TOKEN
  const url = new URL(raw || '')
  if (url.pathname !== '/' || url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('Set TENONBOX_SITE to an HTTPS origin (HTTP is allowed only on loopback).')
  }
  if (!token || !/^[!-~]{8,512}$/.test(token)) throw new Error('Missing or invalid TENONBOX_TOKEN.')
  const request = async (path, init = {}) => {
    const response = await fetch(url.origin + '/api/' + path, {
      ...init, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: 'Bearer ' + token, ...init.headers },
    })
    if (!response.ok) return { error: 'Site refused the request (HTTP ' + response.status + ').' }
    return { value: await response.json() }
  }
  const list = async () => {
    const r = await request('operations')
    if (r.error || !Array.isArray(r.value)) throw new Error(r.error || 'Invalid operation list')
    return r.value
  }
  // Validate at startup, then recheck for every discovery and call.
  const discovery = await request('operations?describe=site')
  if (!Array.isArray(discovery.value?.operations) || typeof discovery.value.siteName !== 'string') throw new Error('Invalid site discovery')
  const handle = serveStdio(() => operationServer({
    list, siteName:discovery.value.siteName, origin:url.origin, call: (name, input, { preview, key }) => request('actions/' + encodeURIComponent(name), {
      method: 'POST', body: JSON.stringify(input),
      headers: { 'content-type': 'application/json', ...(preview && { 'x-preview': 'true' }), ...(typeof key === 'string' && { 'idempotency-key': key }) },
    }),
  }), { transport: new StdioServerTransport(process.stdin, process.stdout, {maxBufferSize: 262144}) })
  process.once('SIGTERM', () => { void handle.close() })
}
main().catch(() => {
  // Nothing but JSON-RPC on stdout; do not print endpoints, credentials, tool args or response bodies.
  console.error('TenonBox MCP: check site origin, credential and site availability.')
  process.exitCode = 1
})

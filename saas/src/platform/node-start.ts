import { definePlugin } from 'nitro'
import { instance } from './runtime.node.server.ts'

// Resume persisted tasks on process startup, even before the next HTTP request.
export default definePlugin(async () => {
  // Match local-first startup. Explicit deployment HOST / NITRO_HOST still wins.
  process.env.HOST ??= '127.0.0.1'
  await instance()
})

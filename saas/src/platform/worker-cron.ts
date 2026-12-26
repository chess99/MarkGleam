import { definePlugin } from 'nitro'
import { scheduled, type Bindings } from './runtime.worker.server.ts'
export default definePlugin(nitro => {
  nitro.hooks.hook('cloudflare:scheduled', async ({ env }) => { await scheduled(env as Bindings) })
})

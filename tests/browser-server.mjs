import { openWorker } from './worker-runtime.mjs'

const mf = await openWorker({ port: 4327, bindings: { TENON_SANDBOX: 'true' } })
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    await mf.dispose()
    process.exit(0)
  })

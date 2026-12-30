import { openWorker } from './worker-runtime.mjs'

const port = Number(process.env.MARKGLEAM_E2E_PORT || 4327)
const mf = await openWorker({ port, bindings: { TENON_SANDBOX: 'true' } })
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    await mf.dispose()
    process.exit(0)
  })

import { AsyncLocalStorage } from 'node:async_hooks'
import { Pool } from 'pg'
import { openPostgres } from './runtime.pg.ts'
import type { EnvMode } from './bootstrap.ts'

// Hyperdrive owns cross-request pooling. pg can reuse sockets only inside this invocation.
async function openHyperdrive(binding: { connectionString: string }, mode: EnvMode) {
  const pool = new Pool({ connectionString: binding.connectionString, max: 2,
    connectionTimeoutMillis: 8000, idleTimeoutMillis: 0, allowExitOnIdle: true })
  pool.on('error', () => { console.error('数据库连接中断') })
  try { return { ...await openPostgres(pool, mode, 'verify'), close: () => pool.end() } }
  catch (error) { await pool.end(); throw error }
}

type Scope = { store?: ReturnType<typeof openHyperdrive>; pending: Set<Promise<unknown>>; closed: boolean }
const local = new AsyncLocalStorage<Scope>()

export function scopedHyperdrive(binding: { connectionString: string }, mode: EnvMode) {
  const scope = local.getStore()
  if (!scope || scope.closed) throw Error('Missing active Worker database scope')
  // Cache the promise before the first await: simultaneous SSR reads share initialization.
  return scope.store ??= openHyperdrive(binding, mode)
}

export function deferInScope<T>(task: Promise<T>) {
  const scope = local.getStore()
  if (!scope) return task
  if (scope.closed) throw Error('Worker database scope already closed')
  scope.pending.add(task)
  task.then(() => scope.pending.delete(task), () => scope.pending.delete(task))
  return task
}

export function withHyperdrive<T>(run: () => T | Promise<T>, signal?: AbortSignal, waitUntil?: (task: Promise<void>) => void): Promise<T> {
  const scope: Scope = { pending: new Set(), closed: false }
  return local.run(scope, async () => {
    let closing: Promise<void> | undefined
    function close() {
      return closing ??= (async () => {
        // Outbox flush and SSE generation can commit after a response was returned.
        while (scope.pending.size) await Promise.allSettled([...scope.pending])
        scope.closed = true
        // openHyperdrive already ends the pool if initialization fails.
        const store = await scope.store?.catch(() => undefined)
        await store?.close()
      })()
    }
    function finishScope() {
      const cleanup = close()
      if (waitUntil) { waitUntil(cleanup); return }
      return cleanup
    }
    try {
      const result = await run()
      if (!(result instanceof Response) || !result.body || !scope.store) { await finishScope(); return result }
      // Preserve backpressure, and keep the request-local socket available for SSE reads.
      const reader = result.body.getReader()
      let cancelPromise: Promise<void> | undefined
      const cancel = (reason?: unknown) => cancelPromise ??= Promise.resolve()
        .then(() => reader.cancel(reason)).finally(finish)
      const abort = () => { void cancel(signal?.reason).catch(() => {}) }
      const finish = async () => { signal?.removeEventListener('abort', abort); await finishScope() }
      if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true })
      return new Response(new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const item = await reader.read()
            if (item.done) { await finish(); controller.close() } else controller.enqueue(item.value)
          } catch (error) { await finish(); controller.error(error) }
        }, cancel,
      }), result) as T
    } catch (error) { await finishScope(); throw error }
  })
}

import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

const ConfirmDialog = lazy(() => import('./confirm-dialog'))
type Request = { message: string; resolve: (allow: boolean) => void; signal: AbortSignal; trigger: HTMLElement | null }
const Context = createContext<(message: string, signal: AbortSignal) => Promise<boolean>>(async () => false)

// Unmounting the originating action (e.g. a filtered table row) cancels its unanswered request.
export function useConfirmation() {
  const ask = useContext(Context)
  const lifecycle = useRef<AbortController | null>(null)
  useEffect(() => {
    lifecycle.current = new AbortController()
    return () => { lifecycle.current?.abort(); lifecycle.current = null }
  }, [])
  return (message: string) => lifecycle.current ? ask(message, lifecycle.current.signal) : Promise.resolve(false)
}

export function ConfirmationProvider({ children, en }: { children: ReactNode; en: boolean }) {
  const [current, set] = useState<Request | null>(null)
  const active = useRef<Request | null>(null)
  const answer = useCallback((allow: boolean) => {
    const request = active.current
    if (!request) return
    active.current = null
    set(null)
    request.resolve(allow && !request.signal.aborted)
  }, [])
  useEffect(() => () => { active.current?.resolve(false); active.current = null }, [])
  const ask = useCallback((message: string, signal: AbortSignal) => new Promise<boolean>(resolve => {
    if (active.current || signal.aborted) { resolve(false); return }
    const cancel = () => answer(false)
    const request = { message, signal, trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      resolve: (allow: boolean) => { signal.removeEventListener('abort', cancel); resolve(allow) } }
    active.current = request
    set(request)
    signal.addEventListener('abort', cancel, { once: true })
  }), [answer])
  return <Context.Provider value={ask}>{children}
    {current && <Suspense fallback={null}><ConfirmDialog message={current.message} en={en} trigger={current.trigger} answer={answer} /></Suspense>}
  </Context.Provider>
}

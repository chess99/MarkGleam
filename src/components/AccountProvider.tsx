import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  clearSocialReturn,
  fetchAccount,
  socialReturn,
  type SignInIssue,
  type AccessSnapshot,
} from '../lib/account'

interface AccountContextValue {
  access: AccessSnapshot | null
  user: AccessSnapshot['user']
  pro: boolean
  loading: boolean
  failed: boolean
  refresh: () => Promise<void>
  socialIssue?: SignInIssue
  sessionChanged: (expectedUser?: string) => Promise<void>
  onPreviewChange: (suppressed: boolean) => void
}

class MissingSession extends Error {}

const AccountContext = createContext<AccountContextValue | null>(null)

export function AccountProvider({
  children,
  onPreviewChange,
}: {
  children: ReactNode
  onPreviewChange: (suppressed: boolean) => void
}) {
  const [access, setAccess] = useState<AccessSnapshot | null>(null)
  const [socialIssue] = useState(socialReturn)
  const returning = useRef(!!socialIssue)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const current = useRef<AbortController | null>(null)
  const changes = useRef<BroadcastChannel | null>(null)

  const refresh = useCallback(async (expectedUser?: string) => {
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    try {
      const snapshot = await fetchAccount(controller.signal)
      if (!controller.signal.aborted) {
        const temporary = snapshot.entitlement === 'trial' || snapshot.entitlement === 'member'
        const expired = temporary && (snapshot.membership?.expiresAt ?? 0) <= Date.now()
        if (snapshot.user && !expired && snapshot.entitlement !== 'free') {
          onPreviewChange(false)
        }
        setAccess(expired ? { ...snapshot, entitlement: 'free', membership: null } : snapshot)
        setFailed(false)
        if (returning.current) {
          returning.current = false
          if (snapshot.user) changes.current?.postMessage('refresh')
        }
        if (expectedUser && snapshot.user?.id !== expectedUser) throw new MissingSession()
      }
    } catch (error) {
      if (controller.signal.aborted && !expectedUser) return
      if (controller.signal.aborted || error instanceof MissingSession) throw error
      setFailed(true)
      setAccess(null)
      throw error
    } finally {
      if (!controller.signal.aborted) {
        current.current = null
        setLoading(false)
      }
    }
  }, [onPreviewChange])

  const sessionChanged = useCallback(
    async (expectedUser?: string) => {
      await refresh(expectedUser)
      changes.current?.postMessage('refresh')
    },
    [refresh],
  )

  useEffect(() => {
    clearSocialReturn()
    const reload = () => {
      void refresh().catch(() => {})
    }
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) reload()
    }
    if ('BroadcastChannel' in window) {
      changes.current = new BroadcastChannel('markgleam-session')
      changes.current.onmessage = reload
    }
    reload()
    window.addEventListener('focus', reload)
    window.addEventListener('pageshow', show)
    return () => {
      current.current?.abort()
      changes.current?.close()
      window.removeEventListener('focus', reload)
      window.removeEventListener('pageshow', show)
    }
  }, [refresh])

  const temporary = access?.entitlement === 'member' || access?.entitlement === 'trial'
  const expiry = temporary ? access.membership?.expiresAt : undefined
  useEffect(() => {
    if (!expiry) return
    let timer: number
    const check = () => {
      const remaining = expiry - Date.now()
      if (remaining > 0) {
        timer = window.setTimeout(check, Math.min(2147483647, remaining))
      } else {
        setAccess((previous) =>
          previous?.membership?.expiresAt === expiry && previous.entitlement !== 'lifetime'
            ? { ...previous, entitlement: 'free', membership: null }
            : previous,
        )
        void refresh().catch(() => {})
      }
    }
    timer = window.setTimeout(check, 0)
    return () => window.clearTimeout(timer)
  }, [expiry, refresh])

  const pro = !!access?.user && (access.entitlement === 'lifetime' || !!expiry)
  return (
    <AccountContext.Provider
      value={{
        access,
        socialIssue,
        onPreviewChange,
        user: access?.user ?? null,
        pro,
        loading,
        failed,
        refresh,
        sessionChanged,
      }}
    >
      {children}
    </AccountContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAccount = () => {
  const context = useContext(AccountContext)
  if (!context) throw new Error('useAccount must be used inside AccountProvider')
  return context
}

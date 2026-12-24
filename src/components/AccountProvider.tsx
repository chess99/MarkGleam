import { endStylePreview } from '../lib/stylePreview'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { fetchAccount, type AccountSnapshot } from '../lib/account'

interface AccountContextValue extends AccountSnapshot {
  loading: boolean
  failed: boolean
  refresh: () => Promise<void>
}

const empty: AccountSnapshot = {
  user: null,
  membership: null,
  operator: false,
  plan: null,
  checkout: null,
  order: null,
  authProviders: { google: false, github: false, email: false },
}
const AccountContext = createContext<AccountContextValue | null>(null)

export function AccountProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<AccountSnapshot>(empty)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const sequence = useRef(0)
  const refresh = useCallback(async () => {
    const current = ++sequence.current
    try {
      const next = await fetchAccount()
      if (sequence.current === current) {
        if (next.membership?.plan === 'pro') endStylePreview()
        setAccount(next)
        setFailed(false)
      }
    } catch (error) {
      if (sequence.current === current) {
        setFailed(true)
        setAccount(empty)
      }
      throw error
    } finally {
      if (sequence.current === current) setLoading(false)
    }
  }, [])
  useEffect(() => {
    const reload = () => {
      void refresh().catch(() => {})
    }
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) reload()
    }
    void Promise.resolve().then(reload)
    window.addEventListener('focus', reload)
    window.addEventListener('pageshow', restore)
    return () => {
      window.removeEventListener('focus', reload)
      window.removeEventListener('pageshow', restore)
    }
  }, [refresh])
  const expiry = account.membership?.expiresAt
  useEffect(() => {
    if (!expiry) return
    const timer = window.setTimeout(
      () => void refresh().catch(() => {}),
      Math.min(2147483647, Math.max(1000, expiry - Date.now() + 100)),
    )
    return () => window.clearTimeout(timer)
  }, [expiry, refresh, account])
  return (
    <AccountContext.Provider value={{ ...account, loading, failed, refresh }}>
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

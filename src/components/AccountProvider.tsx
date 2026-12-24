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
import {
  fetchAccount,
  fetchProductConfig,
  type AccountSnapshot,
  type ProductConfig,
} from '../lib/account'

interface AccountContextValue extends AccountSnapshot {
  config: ProductConfig
  loading: boolean
  failed: boolean
  refresh: () => Promise<void>
}

const fallbackConfig: ProductConfig = {
  payments: { creem: false, stripe: false, alipay: false, wechat: false },
  authProviders: { google: false, github: false, email: false },
}
const empty = { user: null, membership: null }
const AccountContext = createContext<AccountContextValue | null>(null)

export function AccountProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<AccountSnapshot>(empty)
  const [config, setConfig] = useState(fallbackConfig)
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
    }
  }, [])
  useEffect(() => {
    const reload = () => {
      void Promise.allSettled([refresh(), fetchProductConfig().then(setConfig)])
    }
    void Promise.resolve()
      .then(() => Promise.allSettled([refresh(), fetchProductConfig().then(setConfig)]))
      .finally(() => setLoading(false))
    window.addEventListener('focus', reload)
    window.addEventListener('pageshow', reload)
    return () => {
      window.removeEventListener('focus', reload)
      window.removeEventListener('pageshow', reload)
    }
  }, [refresh])
  const expiry = account.membership?.expiresAt
  useEffect(() => {
    if (!expiry) return
    const timer = window.setTimeout(
      () => void Promise.allSettled([refresh()]),
      Math.min(2147483647, Math.max(1000, expiry - Date.now() + 100)),
    )
    return () => window.clearTimeout(timer)
  }, [expiry, refresh, account])
  return (
    <AccountContext.Provider value={{ ...account, config, loading, failed, refresh }}>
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

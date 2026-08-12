import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  claimMembership,
  fetchAccount,
  fetchProductConfig,
  type AccountSnapshot,
  type ClaimSource,
  type ProductConfig,
} from '../lib/account'
import { trackEvent } from '../lib/analytics'
import { useAppStore } from '../store'

interface AccountContextValue extends AccountSnapshot {
  config: ProductConfig
  loading: boolean
  claim: (source: ClaimSource) => Promise<void>
  refresh: () => Promise<void>
  lastClaimedAt: number | null
  claimError: string | null
  lastClaimSource: ClaimSource | null
}

const fallbackConfig: ProductConfig = {
  promotion: { enabled: false, durationDays: 365 },
  prices: {
    annual: { amountCents: 5900, currency: 'CNY' },
    lifetime: { amountCents: 12900, currency: 'CNY' },
  },
  authProviders: { google: false, github: false },
}

const AccountContext = createContext<AccountContextValue | null>(null)

export function AccountProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<AccountSnapshot>({
    user: null,
    membership: null,
  })
  const [config, setConfig] = useState(fallbackConfig)
  const [loading, setLoading] = useState(true)
  const [lastClaimedAt, setLastClaimedAt] = useState<number | null>(null)
  const [claimError, setClaimError] = useState<string | null>(null)
  const [lastClaimSource, setLastClaimSource] = useState<ClaimSource | null>(null)
  const setRemoveWatermark = useAppStore((state) => state.setRemoveWatermark)

  const refresh = useCallback(async () => {
    const next = await fetchAccount()
    setAccount(next)
    if (next.membership?.plan !== 'pro') setRemoveWatermark(false)
  }, [setRemoveWatermark])

  const claim = useCallback(async (source: ClaimSource) => {
    setClaimError(null)
    try {
      const result = await claimMembership(source)
      setAccount((current) => ({ ...current, membership: result.membership }))
      setRemoveWatermark(true)
      setLastClaimedAt(Date.now())
      setLastClaimSource(source)
      trackEvent('membership_claimed', { source })
    } catch (error) {
      setClaimError(error instanceof Error ? error.message : 'claim_failed')
      throw error
    }
  }, [setRemoveWatermark])

  useEffect(() => {
    void Promise.resolve()
      .then(() => Promise.allSettled([
        refresh(),
        fetchProductConfig().then(setConfig),
      ]))
      .finally(() => setLoading(false))
  }, [refresh])

  useEffect(() => {
    if (loading || !account.user) return
    const url = new URL(window.location.href)
    const source = url.searchParams.get('claim') as ClaimSource | null
    if (!source || !['pricing', 'export', 'settings'].includes(source)) return
    url.searchParams.delete('claim')
    window.history.replaceState({}, '', url)
    trackEvent('auth_completed', { source })
    if (account.membership?.plan !== 'pro' && config.promotion.enabled) {
      void Promise.resolve().then(() => claim(source)).catch(() => undefined)
    }
  }, [account.membership?.plan, account.user, claim, config.promotion.enabled, loading])

  const value = useMemo(() => ({
    ...account,
    config,
    loading,
    claim,
    refresh,
    lastClaimedAt,
    claimError,
    lastClaimSource,
  }), [account, claim, claimError, config, lastClaimedAt, lastClaimSource, loading, refresh])

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>
}

// The hook intentionally lives beside its provider so the account contract has
// one source of truth; component refresh remains safe for this module.
// eslint-disable-next-line react-refresh/only-export-components
export const useAccount = () => {
  const context = useContext(AccountContext)
  if (!context) throw new Error('useAccount must be used inside AccountProvider')
  return context
}

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, Gift, Sparkles } from 'lucide-react'
import { t } from '../i18n'
import {
  formatMembershipDate,
  formatPromotionDuration,
  type ClaimSource,
} from '../lib/account'
import { trackEvent } from '../lib/analytics'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { LoginModal } from './LoginModal'
import { ProBadge } from './ProBadge'

interface CleanExportControlProps {
  compact?: boolean
  source?: ClaimSource
  onClaim?: (message: string, kind: 'success' | 'error') => void
}

const confettiPieces = Array.from({ length: 14 }, (_, index) => index)

export function CleanExportControl({
  compact = false,
  source = 'settings',
  onClaim,
}: CleanExportControlProps) {
  const locale = useAppStore((state) => state.locale)
  const removeWatermark = useAppStore((state) => state.export.removeWatermark)
  const setRemoveWatermark = useAppStore((state) => state.setRemoveWatermark)
  const { user, membership, config, claim, lastClaimedAt } = useAccount()
  const [loginOpen, setLoginOpen] = useState(false)
  const [claiming, setClaiming] = useState(false)
  const [celebrating, setCelebrating] = useState(false)
  const celebrationTimer = useRef<number | undefined>(undefined)
  const isMember = membership?.plan === 'pro'
  const promotionOpen = config.promotion.enabled
  const duration = formatPromotionDuration(config.promotion.durationDays, locale)
  const durationLabel = locale === 'zh-CN'
    ? `免费 ${duration}`
    : locale === 'ja'
      ? `${duration}無料`
      : `${duration} free`
  const claimLabel = locale === 'zh-CN'
    ? `登录免费领取 ${duration}`
    : locale === 'ja'
      ? `ログインして ${duration}無料で受け取る`
      : `Sign in to claim ${duration} free`
  const offerDescription = locale === 'zh-CN'
    ? `登录即可免费领取 ${duration} PRO，无需付款且不会自动续费；领取后立即移除预览与导出中的品牌署名。`
    : locale === 'ja'
      ? `ログインすると PRO を ${duration}無料で受け取れます。支払いや自動更新はなく、プレビューと書き出しから署名を削除できます。`
      : `Sign in to claim ${duration} of PRO free with no payment or auto-renewal, then remove the MarkGleam signature from previews and exports.`

  useEffect(() => {
    if (!lastClaimedAt || Date.now() - lastClaimedAt > 3000) return
    celebrationTimer.current = window.setTimeout(() => {
      setCelebrating(true)
      celebrationTimer.current = window.setTimeout(
        () => setCelebrating(false),
        2200,
      )
    }, 0)
    return () => {
      if (celebrationTimer.current) window.clearTimeout(celebrationTimer.current)
    }
  }, [lastClaimedAt])

  const handleClaim = async () => {
    if (isMember || claiming) return
    trackEvent('claim_click', { source })
    if (!user) {
      setLoginOpen(true)
      return
    }
    setClaiming(true)
    try {
      await claim(source)
    } catch {
      onClaim?.(t(locale, 'membershipClaimFailed'), 'error')
    } finally {
      setClaiming(false)
    }
  }

  return (
    <>
      <section
        className={`clean-export-card ${compact ? 'is-compact' : ''} ${
          isMember ? 'is-member' : ''
        } ${celebrating ? 'is-celebrating' : ''}`}
        aria-label={t(locale, 'cleanExportTitle')}
      >
        {celebrating && (
          <div className="claim-confetti" aria-hidden="true">
            {confettiPieces.map((piece) => (
              <i
                key={piece}
                style={{
                  '--x': `${8 + ((piece * 37) % 84)}%`,
                  '--delay': `${(piece % 5) * 45}ms`,
                  '--drift': `${((piece % 7) - 3) * 9}px`,
                } as CSSProperties}
              />
            ))}
          </div>
        )}

        {celebrating ? (
          <div className="claim-success" role="status" aria-live="polite">
            <span className="claim-success-icon" aria-hidden="true">
              <Check size={20} />
            </span>
            <span>
              <strong>{t(locale, 'membershipClaimedTitle')}</strong>
              <small>
                {membership?.expiresAt
                  ? `${t(locale, 'membershipValidUntil')} ${formatMembershipDate(membership.expiresAt, locale)}`
                  : t(locale, 'membershipClaimedBody')}
              </small>
            </span>
          </div>
        ) : (
          <>
            <div className="clean-export-copy">
              <span className="clean-export-icon" aria-hidden="true">
                {isMember ? <Sparkles size={18} /> : <Gift size={18} />}
              </span>
              <span className="clean-export-text">
                <span className="clean-export-heading">
                  <strong>{t(locale, 'cleanExportTitle')}</strong>
                  <ProBadge locale={locale} />
                  <em className={isMember ? 'claimed-badge' : 'limited-badge'}>
                    {isMember
                      ? t(locale, 'membershipActive')
                      : promotionOpen
                        ? durationLabel
                        : t(locale, 'promotionClosed')}
                  </em>
                </span>
                <small>
                  {isMember
                    ? membership?.expiresAt
                      ? `${t(locale, 'membershipValidUntil')} ${formatMembershipDate(membership.expiresAt, locale)}`
                      : t(locale, 'cleanExportActiveDescription')
                    : promotionOpen
                      ? offerDescription
                      : t(locale, 'promotionClosedDescription')}
                </small>
              </span>
            </div>

            {isMember ? (
              <label className="clean-export-toggle">
                <span>{t(locale, 'removeWatermark')}</span>
                <input
                  type="checkbox"
                  checked={removeWatermark}
                  onChange={(event) => {
                    setRemoveWatermark(event.currentTarget.checked)
                    if (event.currentTarget.checked) {
                      trackEvent('clean_export_enabled', { source })
                    }
                  }}
                />
              </label>
            ) : (
              <button
                className="claim-membership"
                type="button"
                disabled={claiming || !promotionOpen}
                onClick={handleClaim}
              >
                <Sparkles size={15} />
                {claiming
                  ? t(locale, 'claimingMembership')
                  : promotionOpen
                    ? claimLabel
                    : t(locale, 'promotionClosed')}
              </button>
            )}

            <p>{t(locale, isMember
              ? 'membershipAccountNotice'
              : promotionOpen
                ? 'claimAccountNotice'
                : 'promotionClosedNotice')}</p>
          </>
        )}
      </section>

      {loginOpen && (
        <LoginModal source={source} onClose={() => setLoginOpen(false)} />
      )}
    </>
  )
}

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, Gift, Sparkles } from 'lucide-react'
import { t } from '../i18n'
import { trackEvent } from '../lib/analytics'
import { useAppStore } from '../store'
import { ProBadge } from './ProBadge'

interface CleanExportControlProps {
  compact?: boolean
  onClaim?: (message: string) => void
}

const confettiPieces = Array.from({ length: 14 }, (_, index) => index)

export function CleanExportControl({
  compact = false,
  onClaim,
}: CleanExportControlProps) {
  const locale = useAppStore((state) => state.locale)
  const membership = useAppStore((state) => state.membership)
  const removeWatermark = useAppStore(
    (state) => state.export.removeWatermark,
  )
  const claimLimitedMembership = useAppStore(
    (state) => state.claimLimitedMembership,
  )
  const setRemoveWatermark = useAppStore(
    (state) => state.setRemoveWatermark,
  )
  const [celebrating, setCelebrating] = useState(false)
  const celebrationTimer = useRef<number | undefined>(undefined)
  const isMember = membership.plan === 'pro'

  useEffect(
    () => () => {
      if (celebrationTimer.current) {
        window.clearTimeout(celebrationTimer.current)
      }
    },
    [],
  )

  const claim = () => {
    if (isMember) return
    claimLimitedMembership()
    setCelebrating(true)
    trackEvent('membership_claimed', {
      access: 'limited_free',
      feature: 'clean_export',
    })
    onClaim?.(t(locale, 'membershipClaimToast'))
    celebrationTimer.current = window.setTimeout(() => {
      setCelebrating(false)
    }, 2200)
  }

  return (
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
              style={
                {
                  '--x': `${8 + ((piece * 37) % 84)}%`,
                  '--delay': `${(piece % 5) * 45}ms`,
                  '--drift': `${((piece % 7) - 3) * 9}px`,
                } as CSSProperties
              }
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
            <small>{t(locale, 'membershipClaimedBody')}</small>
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
                  {t(locale, isMember ? 'membershipActive' : 'limitedFree')}
                </em>
              </span>
              <small>
                {t(
                  locale,
                  isMember
                    ? 'cleanExportActiveDescription'
                    : 'cleanExportDescription',
                )}
              </small>
            </span>
          </div>

          {isMember ? (
            <label className="clean-export-toggle">
              <span>{t(locale, 'removeWatermark')}</span>
              <input
                type="checkbox"
                checked={removeWatermark}
                onChange={(event) =>
                  setRemoveWatermark(event.currentTarget.checked)
                }
              />
            </label>
          ) : (
            <button className="claim-membership" type="button" onClick={claim}>
              <Sparkles size={15} />
              {t(locale, 'claimLimitedMembership')}
            </button>
          )}

          <p>
            {t(
              locale,
              isMember ? 'membershipLocalNotice' : 'claimLocalNotice',
            )}
          </p>
        </>
      )}
    </section>
  )
}

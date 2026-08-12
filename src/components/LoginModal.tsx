import { Github, LogIn } from 'lucide-react'
import { t } from '../i18n'
import {
  startSocialSignIn,
  type AuthProvider,
  type ClaimSource,
} from '../lib/account'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { Modal } from './Modal'

export function LoginModal({
  source,
  onClose,
}: {
  source: ClaimSource
  onClose: () => void
}) {
  const locale = useAppStore((state) => state.locale)
  const { config } = useAccount()
  const claimAvailable = config.promotion.enabled

  const signIn = (provider: AuthProvider) => {
    startSocialSignIn(provider, claimAvailable ? source : null).catch(console.error)
  }

  return (
    <Modal
      title={t(locale, claimAvailable ? 'loginToClaimTitle' : 'signInTitle')}
      onClose={onClose}
      closeLabel={t(locale, 'close')}
      compact
    >
      <div className="login-modal-copy">
        <p>{t(locale, claimAvailable ? 'loginToClaimBody' : 'signInBody')}</p>
        <div className="login-provider-list">
          <button
            type="button"
            disabled={!config.authProviders.google}
            onClick={() => signIn('google')}
          >
            <LogIn size={18} />
            {t(locale, 'continueWithGoogle')}
          </button>
          <button
            type="button"
            disabled={!config.authProviders.github}
            onClick={() => signIn('github')}
          >
            <Github size={18} />
            {t(locale, 'continueWithGitHub')}
          </button>
        </div>
        {!config.authProviders.google && !config.authProviders.github && (
          <p className="login-unavailable">{t(locale, 'loginUnavailable')}</p>
        )}
        <small>{t(locale, 'loginPrivacyNotice')}</small>
      </div>
    </Modal>
  )
}

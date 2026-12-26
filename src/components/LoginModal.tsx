import { GitBranch, LogIn } from 'lucide-react'
import { useState, useEffect } from 'react'
import { t } from '../i18n'
import { PolicyLinks } from './PolicyPage'
import { accountPath, RequestError, sendCode, signIn, startSocialSignIn } from '../lib/account'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { Modal } from './Modal'

export function LoginModal({ onClose }: { onClose: () => void }) {
  const locale = useAppStore((s) => s.locale)
  const l = localize(locale)
  const { access, sessionChanged, refresh, loading, failed } = useAccount()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(() => new URLSearchParams(location.search).has('authError'))
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState('')
  const [invite, setInvite] = useState<string>()
  const [sent, setSent] = useState(false)
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const url = new URL(location.href)
    if (url.searchParams.has('authError')) {
      url.searchParams.delete('authError')
      history.replaceState(history.state, '', url)
    }
  }, [])
  useEffect(() => {
    if (!seconds) return
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [seconds])

  const submit = async (verify: boolean) => {
    setBusy(true)
    setError(false)
    try {
      if (verify) {
        await signIn(email.trim(), code, locale, invite?.trim())
        await sessionChanged()
        onClose()
      } else {
        const result = await sendCode(email.trim(), locale)
        setPreview(access?.sandbox ? (result.previewCode ?? '') : '')
        setSent(true)
        setSeconds(result.retryAfter ?? 60)
        setCode('')
      }
    } catch (err) {
      if (err instanceof RequestError && err.code === 'invitation_required') {
        setInvite('')
      } else {
        if (err instanceof RequestError && err.retryAfter) setSeconds(err.retryAfter)
        setError(true)
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={t(locale, 'signInTitle')}
      onClose={onClose}
      closeLabel={t(locale, 'close')}
      compact
    >
      <div className="login-modal-copy">
        <p>{t(locale, 'signInBody')}</p>
        {access?.oauth.length ? (
          <div className="login-provider-list">
            {access.oauth.includes('google') && (
              <button disabled={busy} onClick={() => startSocialSignIn('google', locale)}>
                <LogIn size={18} />
                {t(locale, 'continueWithGoogle')}
              </button>
            )}
            {access.oauth.includes('github') && (
              <button disabled={busy} onClick={() => startSocialSignIn('github', locale)}>
                <GitBranch size={18} />
                {t(locale, 'continueWithGitHub')}
              </button>
            )}
          </div>
        ) : null}
        {access?.emailOtp && (
          <form
            className="otp-form"
            onSubmit={(event) => {
              event.preventDefault()
              void submit(sent)
            }}
          >
            <label>
              {l('邮箱地址', 'Email address', 'メールアドレス')}
              <input
                required
                type="email"
                autoComplete="email"
                maxLength={254}
                value={email}
                disabled={busy}
                onChange={(event) => {
                  setEmail(event.target.value)
                  setSent(false)
                  setCode('')
                  setInvite(undefined)
                  setPreview('')
                  setSeconds(0)
                  setError(false)
                }}
              />
            </label>
            {sent && (
              <>
                {preview && (
                  <small role="status">
                    {l('本地验证码', 'Local sign-in code', 'ローカル確認コード')} ·{' '}
                    <code>{preview}</code>
                  </small>
                )}
                <label>
                  {l(
                    '6 位验证码 · 5 分钟有效',
                    '6-digit code · valid for 5 minutes',
                    '6桁のコード · 5分間有効',
                  )}
                  <input
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    required
                    pattern="[0-9]{6}"
                    maxLength={6}
                    value={code}
                    disabled={busy}
                    onChange={(event) => setCode(event.target.value.trim())}
                  />
                </label>
                {invite !== undefined && (
                  <label>
                    {l('邀请码', 'Invitation code', '招待コード')}
                    <input
                      required
                      value={invite}
                      onChange={(e) => setInvite(e.target.value)}
                      disabled={busy}
                    />
                  </label>
                )}
                <button
                  type="button"
                  disabled={busy || seconds > 0}
                  onClick={() => void submit(false)}
                >
                  {l('重新发送', 'Resend code', '再送信')} {seconds > 0 && seconds + 's'}
                </button>
              </>
            )}
            <button className="primary-button" disabled={busy || (!sent && seconds > 0)}>
              {busy
                ? '…'
                : sent
                  ? l('验证并登录', 'Verify & sign in', '確認してログイン')
                  : l('发送登录验证码', 'Email me a code', 'コードを送信')}
            </button>
          </form>
        )}
        {loading ? (
          <small role="status">…</small>
        ) : failed ? (
          <button
            className="asset-button"
            disabled={busy}
            onClick={() => void refresh().catch(() => {})}
          >
            {l(
              '无法读取登录方式，重试',
              'Unable to load sign-in methods. Retry',
              'ログイン方法を再読み込み',
            )}
          </button>
        ) : (
          <a
            className="account-link"
            href={
              accountPath(locale, '/sign-in') +
              '?callbackUrl=' +
              encodeURIComponent(location.pathname)
            }
          >
            {l('使用邮箱和密码', 'Use email and password', 'メールとパスワードを使う')}
          </a>
        )}
        {error && (
          <p role="alert">
            {sent
              ? l(
                  '请检查验证码或稍后重试。',
                  'Check your code or try again shortly.',
                  'コードを確認してから、もう一度お試しください。',
                )
              : l(
                  '登录请求失败，请稍后重试。',
                  'Sign-in failed. Please try again.',
                  'ログインに失敗しました。もう一度お試しください。',
                )}
          </p>
        )}
        <PolicyLinks locale={locale} />
      </div>
    </Modal>
  )
}

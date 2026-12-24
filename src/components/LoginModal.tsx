import { PolicyLinks } from './PolicyPage'
import { Github, LogIn } from 'lucide-react'
import { useState, useEffect } from 'react'
import { t } from '../i18n'
import { api, startSocialSignIn } from '../lib/account'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { Modal } from './Modal'

export function LoginModal({ onClose }: { onClose: () => void }) {
  const locale = useAppStore((s) => s.locale)
  const l = localize(locale)
  const { authProviders: providers, refresh, loading } = useAccount()
  const [busy, setBusy] = useState(false)
  const [limited, setLimited] = useState(false)
  const [error, setError] = useState(() => new URLSearchParams(location.search).has('authError'))
  useEffect(() => {
    const url = new URL(location.href)
    if (url.searchParams.has('authError')) {
      url.searchParams.delete('authError')
      url.searchParams.delete('error')
      url.searchParams.delete('error_description')
      history.replaceState(history.state, '', url)
    }
  }, [])
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState('')
  const [sent, setSent] = useState(false)
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    if (seconds === 0) return
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [seconds])
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setLimited(false)
    setError(false)
    try {
      await action()
    } catch (error) {
      setLimited((error as { status?: number }).status === 429)
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const send = async () => {
    const reply = await api<{ previewCode?: string }>('auth/otp/send', { email: email.trim() })
    setPreview(reply.previewCode ?? '')
    setSent(true)
    setSeconds(60)
    setCode('')
  }
  const verify = async () => {
    await api('auth/otp/verify', { email: email.trim(), otp: code })
    await refresh()
    onClose()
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
        <div className="login-provider-list">
          {providers.google && (
            <button disabled={busy} onClick={() => run(async () => startSocialSignIn('google'))}>
              <LogIn size={18} />
              {t(locale, 'continueWithGoogle')}
            </button>
          )}
          {providers.github && (
            <button disabled={busy} onClick={() => run(async () => startSocialSignIn('github'))}>
              <Github size={18} />
              {t(locale, 'continueWithGitHub')}
            </button>
          )}
        </div>
        {providers.email && (
          <form
            method="post"
            className="otp-form"
            onSubmit={(e) => {
              e.preventDefault()
              void run(sent ? verify : send)
            }}
          >
            <label>
              {l('邮箱地址', 'Email address', 'メールアドレス')}
              <input
                required
                autoComplete="email"
                type="email"
                value={email}
                disabled={busy}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setSent(false)
                  setError(false)
                }}
              />
            </label>
            {sent && (
              <>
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
                    onChange={(e) => setCode(e.target.value.trim())}
                  />
                </label>
                {preview && (
                  <small role="status">
                    {l('本机沙盒验证码', 'Local sandbox code', 'ローカルテストコード')} · {preview}
                  </small>
                )}
                <button type="button" disabled={busy || seconds > 0} onClick={() => run(send)}>
                  {l('重新发送', 'Resend code', '再送信')} {seconds > 0 && seconds + 's'}
                </button>
              </>
            )}
            <button className="primary-button" disabled={busy}>
              {busy
                ? '…'
                : sent
                  ? l('验证并登录', 'Verify & sign in', '確認してログイン')
                  : l('发送登录验证码', 'Email me a code', 'コードを送信')}
            </button>
          </form>
        )}
        {!loading && !Object.values(providers).some(Boolean) && (
          <p>{t(locale, 'loginUnavailable')}</p>
        )}
        {error && (
          <p role="alert">
            {limited
              ? l(
                  '请求过于频繁，请在一分钟后重试。',
                  'Too many attempts. Try again in a minute.',
                  '1 分後に再度お試しください。',
                )
              : sent
                ? l(
                    '验证码错误或已过期，请重试。',
                    'Invalid or expired code. Try again.',
                    'コードが無効か期限切れです。',
                  )
                : l(
                    '登录请求失败，请稍后重试。',
                    'Sign-in failed. Please try again.',
                    'ログインに失敗しました。再度お試しください。',
                  )}
          </p>
        )}
        <PolicyLinks locale={locale} />
      </div>
    </Modal>
  )
}

import { GitBranch, LogIn } from 'lucide-react'
import { useState, useEffect, useRef } from 'react'
import { t } from '../i18n'
import { PolicyLinks } from './PolicyPage'
import {
  accountPath,
  RequestError,
  sendCode,
  signIn,
  startSocialSignIn,
  clearSocialReturn,
  type AuthProvider,
  type SignInIssue,
} from '../lib/account'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { Modal } from './Modal'

type Issue = SignInIssue | 'invite_invalid' | 'rate' | 'send' | 'code' | 'connection' | 'blocked'

export function LoginModal({
  onClose,
  initialIssue,
}: {
  onClose: () => void
  initialIssue?: SignInIssue
}) {
  const locale = useAppStore((s) => s.locale)
  const l = localize(locale)
  const { access, sessionChanged, refresh, loading, failed } = useAccount()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Issue | undefined>(initialIssue)
  const [connecting, setConnecting] = useState<AuthProvider>()
  const transfer = useRef<AbortController | null>(null)
  const inviteInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState('')
  const [invite, setInvite] = useState('')
  const [inviteRequired, requireInvite] = useState(initialIssue === 'invitation_required')
  const invited = access?.registration === 'invite' || inviteRequired
  const [sent, setSent] = useState(false)
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const resume = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      transfer.current?.abort()
      transfer.current = null
      clearSocialReturn()
      setConnecting(undefined)
      setBusy(false)
    }
    window.addEventListener('pageshow', resume)
    return () => {
      transfer.current?.abort()
      window.removeEventListener('pageshow', resume)
    }
  }, [])
  useEffect(() => {
    if (error === 'invitation_required' || error === 'invite_invalid') inviteInput.current?.focus()
    else if (!busy && sent && !error) codeInput.current?.focus()
    else if (!busy && error === 'code') codeInput.current?.select()
  }, [busy, error, sent])
  useEffect(() => {
    if (!seconds) return
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [seconds])

  const feedback: Record<Issue, string> = {
    invitation_required: l(
      '首次注册需要适用于该邮箱的有效邀请码。请填写后重试。',
      'A valid invitation for this email is required. Enter your code and try again.',
      '初回登録にはこのメールアドレスに有効な招待コードが必要です。入力後にもう一度お試しください。',
    ),
    invite_invalid: l(
      '邀请码无效、已过期或不适用于此邮箱，请核对后重试。',
      'This invitation is invalid, expired or for a different email. Check your code and email.',
      '招待コードが無効、期限切れ、またはメールアドレスが異なります。',
    ),
    cancelled: l(
      '你已取消授权，可重新登录或选择其他方式。',
      'Sign-in was cancelled. Try again or choose another method.',
      '認証がキャンセルされました。別の方法でもログインできます。',
    ),
    email_unverified: l(
      '请先在授权平台验证邮箱，或使用邮箱验证码登录。',
      'Verify your email with the provider or sign in with an email code.',
      '認証先でメールアドレスを確認するか、メール認証コードを使ってください。',
    ),
    oauth: l(
      '第三方登录未完成。请重新授权或换一种登录方式。',
      'Social sign-in did not complete. Try authorizing again or use another method.',
      '外部サービスでのログインが完了しませんでした。再度認証するか別の方法をお試しください。',
    ),
    session: l(
      '未能确认登录状态。请允许本站使用 Cookie，再重新登录。',
      'We couldn’t confirm your session. Allow cookies for this site and sign in again.',
      'ログイン状態を確認できません。このサイトの Cookie を許可してから再度ログインしてください。',
    ),
    rate: l(
      '操作太频繁，请稍后再试。',
      'Too many attempts. Please wait before trying again.',
      '試行回数が多すぎます。しばらくお待ちください。',
    ),
    send: l(
      '验证码发送失败，请检查邮箱地址或换一种登录方式。',
      'Could not send a code. Check your email address or choose another method.',
      '認証コードを送信できません。メールアドレスを確認するか別の方法をお試しください。',
    ),
    code: l(
      '验证码错误或已过期。请核对邮件或重新发送。',
      'The code is incorrect or expired. Check your email or request a new code.',
      '認証コードが正しくないか期限切れです。メールを確認するか再送信してください。',
    ),
    connection: l(
      '暂时无法连接，请检查网络后重试。',
      'Could not connect. Check your connection and try again.',
      '接続できません。通信環境を確認して再度お試しください。',
    ),
    blocked: l(
      '此账号暂时无法登录，请联系客服。',
      'This account cannot sign in right now. Contact support.',
      'このアカウントは現在ログインできません。サポートにお問い合わせください。',
    ),
  }

  const authorize = async (provider: AuthProvider) => {
    if (busy || transfer.current) return
    const controller = new AbortController()
    transfer.current = controller
    setConnecting(provider)
    setError(undefined)
    setBusy(true)
    try {
      await startSocialSignIn(
        provider,
        locale,
        invited ? invite.trim() : undefined,
        controller.signal,
      )
    } catch (err) {
      if (controller.signal.aborted) return
      transfer.current = null
      setConnecting(undefined)
      setBusy(false)
      setError(
        err instanceof RequestError && err.status === 429
          ? 'rate'
          : err instanceof RequestError && [400, 403].includes(err.status)
            ? 'invite_invalid'
            : 'connection',
      )
    }
  }

  const submit = async (verify: boolean) => {
    if (busy) return
    setBusy(true)
    setError(undefined)
    let accepted = false
    try {
      if (verify) {
        const result = await signIn(email.trim(), code, locale, invite.trim())
        accepted = true
        await sessionChanged(result.user.id)
        onClose()
      } else {
        const result = await sendCode(email.trim(), locale)
        setPreview(access?.sandbox ? (result.previewCode ?? '') : '')
        setSent(true)
        setSeconds(result.retryAfter ?? 60)
        setCode('')
      }
    } catch (err) {
      if (accepted) {
        setSent(false)
        setCode('')
        setPreview('')
        setError('session')
      } else if (err instanceof RequestError && err.code === 'invitation_required') {
        requireInvite(true)
        setError(invite.trim() ? 'invite_invalid' : 'invitation_required')
      } else if (err instanceof RequestError && err.status === 429) {
        setSeconds(err.retryAfter || 60)
        setError('rate')
      } else if (!(err instanceof RequestError)) setError('connection')
      else if (err.status === 403) setError('blocked')
      else setError(verify ? 'code' : 'send')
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
        {invited && (
          <div className="invitation-field">
            <label>
              {l('首次注册邀请码', 'Invitation code for new accounts', '初回登録用の招待コード')}
              <input
                ref={inviteInput}
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={128}
                disabled={busy}
                value={invite}
                aria-describedby="invite-help"
                aria-invalid={error === 'invite_invalid' || error === 'invitation_required'}
                onChange={(event) => {
                  setInvite(event.target.value)
                  setError(undefined)
                }}
              />
            </label>
            <small id="invite-help">
              {l(
                '首次注册请先填写邀请码，再选择登录方式。已有账号可留空。',
                'Enter your invitation before choosing a sign-in method. Already have an account? Leave this blank.',
                '初回登録時は招待コードを入力してからログイン方法を選んでください。登録済みの方は空欄で進めます。',
              )}
            </small>
          </div>
        )}
        {error && (
          <p role="alert" className="login-feedback">
            {feedback[error]}
          </p>
        )}
        {access?.oauth.length ? (
          <div className="login-provider-list">
            {access.oauth.includes('google') && (
              <button disabled={busy} onClick={() => void authorize('google')}>
                <LogIn size={18} />
                {connecting === 'google'
                  ? l('正在前往 Google…', 'Connecting to Google…', 'Google に接続中…')
                  : t(locale, 'continueWithGoogle')}
              </button>
            )}
            {access.oauth.includes('github') && (
              <button disabled={busy} onClick={() => void authorize('github')}>
                <GitBranch size={18} />
                {connecting === 'github'
                  ? l('正在前往 GitHub…', 'Connecting to GitHub…', 'GitHub に接続中…')
                  : t(locale, 'continueWithGitHub')}
              </button>
            )}
          </div>
        ) : null}
        {access?.emailOtp && (
          <form
            method="post"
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
                  setPreview('')
                  setSeconds(0)
                  setError(undefined)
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
                    ref={codeInput}
                    aria-invalid={error === 'code'}
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    required
                    pattern="[0-9]{6}"
                    maxLength={12}
                    value={code}
                    disabled={busy}
                    onChange={(event) => {
                      setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))
                      if (error === 'code') setError(undefined)
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={busy || seconds > 0}
                  onClick={() => void submit(false)}
                >
                  {l('重新发送', 'Resend code', '再送信')} {seconds > 0 && seconds + 's'}
                </button>
              </>
            )}
            <button
              className="primary-button"
              disabled={busy || (sent && code.length !== 6) || ((!sent || error === 'rate') && seconds > 0)}
            >
              {busy && !connecting
                ? '…'
                : sent
                  ? l('验证并登录', 'Verify & sign in', '確認してログイン')
                  : l('发送登录验证码', 'Email me a code', 'コードを送信')}
              {(!sent || error === 'rate') && seconds > 0 && ' ' + seconds + 's'}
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
        <PolicyLinks locale={locale} />
      </div>
    </Modal>
  )
}

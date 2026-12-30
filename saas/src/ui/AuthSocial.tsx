import { useEffect, useRef, useState } from 'react'
import { Alert } from '../components/ui/feedback'
import { Button, buttonVariants } from '../components/ui/button'
import { request, useUi, type Result } from './common'

type GoogleMoment = {
  isNotDisplayed?: () => boolean
  isSkippedMoment?: () => boolean
  isDismissedMoment?: () => boolean
}
type GoogleId = {
  initialize(options: {
    client_id: string
    callback: (r: { credential?: string }) => void
    auto_select: false
    context: 'signup' | 'signin'
    nonce: string
  }): void
  prompt(listener: (m: GoogleMoment) => void): void
  cancel(): void
}
type GoogleWindow = Window & { google?: { accounts?: { id?: GoogleId } } }
const googleId = () => (window as GoogleWindow).google?.accounts?.id
let sdk: Promise<GoogleId> | undefined
function loadGoogle() {
  const already = googleId()
  if (already) return Promise.resolve(already)
  return (sdk ??= new Promise<GoogleId>((resolve, reject) => {
    const node = document.createElement('script')
    node.src = 'https://accounts.google.com/gsi/client'
    node.async = true
    node.referrerPolicy = 'no-referrer'
    function finish(use?: GoogleId) {
      clearTimeout(timer)
      if (use) resolve(use)
      else {
        sdk = undefined
        node.remove()
        reject(Error('Google Identity Services unavailable'))
      }
    }
    const timer = setTimeout(() => finish(), 10000)
    node.onload = () => finish(googleId())
    node.onerror = () => finish()
    document.head.appendChild(node)
  }))
}

export function AuthSocial({
  callbackUrl,
  disabled,
  register,
  invite,
  onSignedIn,
}: {
  callbackUrl?: string
  disabled: boolean
  register: boolean
  invite: string
  onSignedIn: (result: Result) => void
}) {
  const { t, state, run, busy, en } = useUi('auth/')
  const params = new URLSearchParams()
  if (!en) params.set('lang', 'zh')
  if (callbackUrl) params.set('callbackUrl', callbackUrl)
  const oauthHref = (provider: string) => '/api/auth/oauth/' + provider + (params.size ? '?' + params : '')
  const gated = register && state.registration === 'invite'
  const client = state.sandbox ? undefined : state.googleOneTapClient
  const allowTap = !!client && !state.user && (register || state.registration !== 'invite')
  const options = state.oauth.filter((v) => v === 'google' || v === 'github')
  const ready = !gated || invite.trim().length > 0
  const [pending, setPending] = useState<'bridge' | 'prompt' | null>(null),
    [message, setMessage] = useState('')
  const generation = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const active = useRef<GoogleId | undefined>(undefined)
  const transport = useRef<AbortController | undefined>(undefined)
  function stop(show: boolean = true) {
    generation.current++
    clearTimeout(timer.current)
    transport.current?.abort()
    transport.current = undefined
    const instance = active.current
    active.current = undefined
    try {
      instance?.cancel()
    } catch {
      /* Prompt already dismissed. */
    }
    if (show) setPending(null)
  }
  useEffect(() => {
    setPending(null)
    setMessage('')
    return () => stop(false)
  }, [invite, register, client, state.registration, en, callbackUrl, disabled])
  async function begin(provider: string) {
    if (disabled || busy || transport.current || pending || !ready) return
    const id = ++generation.current
    const controller = (transport.current = new AbortController())
    setPending('bridge')
    setMessage('')
    try {
      if (gated) {
        const result = await request('auth/invitation', { invite: invite.trim() }, controller.signal)
        if (result.ok !== true) throw Error('Invitation unavailable')
      }
    } catch {
      if (generation.current === id) {
        stop()
        setMessage(
          t(
            '邀请码无效、已过期，或暂时无法验证。请核对后重试。',
            'The invitation is invalid, expired or could not be checked. Check it and try again.',
          ),
        )
      }
      return
    }
    if (generation.current !== id) return
    if (provider !== 'one-tap') {
      window.location.assign(oauthHref(provider))
      return
    }
    if (!client) return stop()
    try {
      const challenge = await request('auth/one-tap/challenge', {}, controller.signal)
      if (generation.current !== id) return
      if (typeof challenge.nonce !== 'string' || !challenge.nonce) throw Error('Missing One Tap nonce')
      const bridge = await loadGoogle()
      if (generation.current !== id) return
      active.current = bridge
      setPending('prompt')
      bridge.initialize({
        client_id: client,
        nonce: challenge.nonce,
        auto_select: false,
        context: register ? 'signup' : 'signin',
        callback: ({ credential }) => {
          if (generation.current !== id || !credential) return
          generation.current++
          clearTimeout(timer.current)
          active.current = undefined
          transport.current = undefined
          setPending(null)
          void run('auth/one-tap', { idToken: credential }, onSignedIn)
        },
      })
      function fallback() {
        if (generation.current !== id) return
        stop()
        setMessage(
          t(
            'Google 一键登录未完成。你也可以用普通 Google 登录或邮箱。',
            'One Tap didn’t finish. Standard Google sign-in and email are still available.',
          ),
        )
      }
      timer.current = setTimeout(fallback, 45000)
      bridge.prompt((moment) => {
        if (moment.isNotDisplayed?.() || moment.isSkippedMoment?.() || moment.isDismissedMoment?.()) fallback()
      })
    } catch {
      if (generation.current !== id) return
      stop()
      setMessage(
        t(
          '无法打开 Google 一键登录。请改用普通 Google 登录或邮箱。',
          'Could not open One Tap. Try standard Google sign-in or email.',
        ),
      )
    }
  }
  if (!options.length && !allowTap) return null
  return (
    <section aria-label={t('第三方账户', 'Social sign-in')} inert={disabled} className="grid gap-2 inert:opacity-50">
      {options.map((provider) => {
        const name = provider === 'google' ? 'Google' : 'GitHub'
        const label = t('用 ' + name + (register ? ' 注册' : ' 登录'), 'Continue with ' + name)
        if (!gated && !pending)
          return (
            <a key={provider} className={buttonVariants({ variant: 'outline' })} href={oauthHref(provider)}>
              {label}
            </a>
          )
        return (
          <Button
            key={provider}
            variant="outline"
            disabled={busy || !!pending || !ready}
            onClick={() => void begin(provider)}
          >
            {label}
          </Button>
        )
      })}
      {allowTap && (
        <Button variant="outline" disabled={busy || !!pending || !ready} onClick={() => void begin('one-tap')}>
          {t('Google 一键登录', 'Google One Tap')}
        </Button>
      )}
      {gated && !ready && (
        <p className="text-sm text-muted-foreground">
          {t('先填写邀请码，再选择第三方账户。', 'Enter the invitation code before choosing a provider.')}
        </p>
      )}
      {pending && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <small role="status">
            {pending === 'bridge'
              ? t('正在准备第三方登录…', 'Preparing sign-in…')
              : t('请在 Google 窗口中继续。', 'Continue in the Google prompt.')}
          </small>
          <Button variant="ghost" size="sm" onClick={() => stop()}>
            {t('取消', 'Cancel')}
          </Button>
        </div>
      )}
      {message && <Alert tone="danger">{message}</Alert>}
    </section>
  )
}

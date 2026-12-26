import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Mail } from 'lucide-react'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Alert } from '../components/ui/feedback'
import { Busy, siteFetch, useUi } from './common'

const field = 'grid min-w-0 gap-1.5 text-sm font-semibold [&_input]:font-normal'
const storageKey = 'tenon:login-code:cooldown'
const digits = (value: string) => value.normalize('NFKC').replace(/\D/g, '')

// 跨标签页同步发送冷却。只记录邮箱摘要和截止时间，验证码和邮箱原文留在当前表单。
async function addressKey(email: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email))
  return Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, '0')).join('')
}
function cooldowns(): Record<string, number> {
  try {
    const rows = JSON.parse(localStorage.getItem(storageKey) || '{}')
    const now = Date.now()
    const active = Object.entries(rows).filter(
      ([id, until]) =>
        /^[a-f0-9]{64}$/.test(id) && typeof until === 'number' && until > now && until <= now + 3600_000,
    )
    const result = Object.fromEntries(active) as Record<string, number>
    if (active.length !== Object.keys(rows).length) {
      if (active.length) localStorage.setItem(storageKey, JSON.stringify(result))
      else localStorage.removeItem(storageKey)
    }
    return result
  } catch {
    return {}
  }
}

function useCountdown(until: number) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    tick(Date.now())
    if (until <= Date.now()) return
    const handle = window.setInterval(() => {
      tick(Date.now())
      if (Date.now() >= until) window.clearInterval(handle)
    }, 1000)
    return () => window.clearInterval(handle)
  }, [until])
  return Math.max(0, Math.ceil((until - now) / 1000))
}

function useCooldown(email: string) {
  const [until, setUntil] = useState({ email: '', time: 0, elsewhere: false })
  useEffect(() => {
    if (!email.includes('@')) return
    let active = true
    let key: string
    function sync(event?: StorageEvent) {
      if (!active || !key || (event && event.key !== storageKey)) return
      const time = cooldowns()[key]
      if (time)
        setUntil((prior) =>
          prior.time === time && prior.email === email ? prior : { email, time, elsewhere: !!event },
        )
    }
    void addressKey(email)
      .then((value) => {
        key = value
        sync()
      })
      .catch(() => {})
    window.addEventListener('storage', sync)
    return () => {
      active = false
      window.removeEventListener('storage', sync)
    }
  }, [email])
  const seconds = useCountdown(until.email === email ? until.time : 0)
  useEffect(() => {
    if (!until.time) return
    const timer = window.setTimeout(cooldowns, Math.max(0, until.time - Date.now() + 50))
    return () => window.clearTimeout(timer)
  }, [until.time])
  function start(seconds: number) {
    const time = Date.now() + seconds * 1000
    setUntil({ email, time, elsewhere: false })
    void addressKey(email)
      .then((key) => {
        localStorage.setItem(storageKey, JSON.stringify({ ...cooldowns(), [key]: time }))
      })
      .catch(() => {}) // 禁用存储时保留当前表单的冷却，服务端仍独立限流。
  }
  return { seconds, start, elsewhere: until.email === email && until.elsewhere ? until.time : 0 }
}

type Props = {
  register: boolean
  email: string
  onEmail: (value: string) => void
  invite: string
  invitationField: ReactNode
  referral?: string
  onPending: (pending: boolean) => void
  onSignedIn: () => void
}

export function EmailOtp({
  register,
  email,
  onEmail,
  invite,
  invitationField,
  referral,
  onPending,
  onSignedIn,
}: Props) {
  const { t, state, busy } = useUi('auth/')
  const account = email.trim().toLowerCase()
  const { seconds, start, elsewhere } = useCooldown(account)
  const [verifyAfter, setVerifyAfter] = useState(0)
  const verifyWait = useCountdown(verifyAfter)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [expiresAt, setExpiresAt] = useState(0)
  const [expired, setExpired] = useState(false)
  const [preview, setPreview] = useState('')
  const [needsInvite, requireInvite] = useState(false)
  const [pending, setPending] = useState<'send' | 'verify' | null>(null)
  const [failure, setFailure] = useState('')
  const [invalid, setInvalid] = useState(false)
  const codeInput = useRef<HTMLInputElement>(null)
  const focusAfterRender = useRef<'code' | 'select' | 'invite' | null>(null)
  const inflight = useRef<AbortController | null>(null)
  const gated = state.registration === 'invite' && (register || needsInvite)
  const locked = busy || !!pending
  const cooling = seconds > 0
  const waiting = sent || cooling
  const sandbox = state.sandbox && state.accountMail === 'sandbox'

  // 发送回执到达时输入框可能未挂载或仍处于禁用状态，提交渲染后再聚焦。
  useEffect(() => {
    const target = focusAfterRender.current
    if (locked || !target) return
    focusAfterRender.current = null
    if (target === 'invite') document.getElementById('auth-invite')?.focus()
    else {
      codeInput.current?.focus()
      if (target === 'select') codeInput.current?.select()
    }
  })

  useEffect(() => {
    if (cooling) setSent(true)
  }, [cooling])
  useEffect(() => {
    if (!elsewhere) return
    // 另一标签页已切换到新验证码，避免把旧码带入新的验证尝试。
    setCode('')
    setPreview('')
    setExpiresAt(0)
    setExpired(false)
    setInvalid(false)
    setFailure('')
  }, [elsewhere])
  useEffect(
    () => () => {
      inflight.current?.abort()
      onPending(false)
    },
    [onPending],
  )
  useEffect(() => {
    if (!expiresAt) return
    const timer = window.setTimeout(
      () => {
        setExpired(true)
        setPreview('')
        setCode('')
      },
      Math.max(0, expiresAt - Date.now()),
    )
    return () => window.clearTimeout(timer)
  }, [expiresAt])

  function changeEmail(value: string) {
    onEmail(value)
    if (value.trim().toLowerCase() === account) return
    setSent(false)
    setExpiresAt(0)
    setVerifyAfter(0)
    setExpired(false)
    setFailure('')
    setInvalid(false)
    setPreview('')
    setCode('')
    requireInvite(false)
  }
  function enter(value: string) {
    setCode(digits(value).slice(0, 6))
    setInvalid(false)
    setFailure('')
  }

  async function submit(action: 'send' | 'verify') {
    if (
      locked ||
      inflight.current ||
      !account ||
      (gated && !invite) ||
      (action === 'send' ? seconds > 0 : code.length !== 6 || expired || verifyWait > 0)
    )
      return
    const controller = new AbortController()
    inflight.current = controller
    const timer = window.setTimeout(() => controller.abort('timeout'), 30_000)
    setPending(action)
    onPending(true)
    setFailure('')
    setInvalid(false)
    try {
      const res = await siteFetch('/api/auth/otp/' + action, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          email: account,
          ...(gated && { invite }),
          ...(action === 'verify' && { otp: code, name: name.trim() || undefined, ref: referral }),
        }),
      })
      const data = await res.json()
      if (controller.signal.aborted) return
      if (!res.ok || data.ok !== true) {
        if (res.status === 429) {
          const retryAfter = Number(data.retryAfter) || Number(res.headers.get('Retry-After')) || 60
          if (action === 'send') {
            start(retryAfter)
            setSent(true)
          } else setVerifyAfter(Date.now() + retryAfter * 1000)
        }
        if (res.status === 403 && data.errorCode === 'invitation_required') {
          requireInvite(true)
          focusAfterRender.current = 'invite'
        } else if (action === 'verify' && res.status === 401) {
          setInvalid(true)
          focusAfterRender.current = 'select'
        }
        setFailure(data.error || t('登录未完成，请重试。', 'Sign-in didn’t finish. Try again.'))
        return
      }
      if (action === 'send') {
        start(Number(data.retryAfter) || Number(res.headers.get('X-OTP-Resend-After')) || 60)
        setExpiresAt(
          Date.now() + (Number(data.expiresIn) || Number(res.headers.get('X-OTP-Expires-In')) || 300) * 1000,
        )
        setExpired(false)
        setSent(true)
        setCode('')
        setPreview(sandbox && /^\d{6}$/.test(data.previewCode) ? data.previewCode : '')
        focusAfterRender.current = 'code'
      } else {
        window.clearTimeout(timer)
        if (!controller.signal.aborted) onSignedIn()
      }
    } catch {
      if (!controller.signal.aborted || controller.signal.reason === 'timeout')
        setFailure(t('连接中断，请检查网络后重试。', 'Connection interrupted. Check your network and try again.'))
    } finally {
      window.clearTimeout(timer)
      inflight.current = null
      setPending(null)
      onPending(false)
    }
  }

  const verify = waiting && !expired
  return (
    <form
      method="post"
      aria-busy={locked}
      className="grid min-w-0 gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit(verify ? 'verify' : 'send')
      }}
    >
      {gated && invitationField}
      {register && (
        <label className={field}>
          {t('昵称（可选）', 'Name (optional)')}
          <Input
            name="name"
            autoComplete="name"
            maxLength={60}
            disabled={locked}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      )}
      <label className={field}>
        {t('邮箱', 'Email')}
        <Input
          name="email"
          type="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
          placeholder="name@example.com"
          value={email}
          disabled={locked}
          onChange={(e) => changeEmail(e.target.value)}
        />
      </label>
      {waiting && (
        <div className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <label htmlFor="otp-code" className="text-sm font-semibold">
              {t('6 位验证码', '6-digit code')}
            </label>
            {!expired && (
              <Button
                variant="ghost"
                size="sm"
                className="px-1 text-accent-foreground tabular-nums"
                disabled={locked || seconds > 0 || (gated && !invite)}
                onClick={() => void submit('send')}
              >
                {seconds ? t(`${seconds} 秒后重发`, `Resend in ${seconds}s`) : t('重新发送', 'Resend code')}
              </Button>
            )}
          </div>
          <Input
            id="otp-code"
            ref={codeInput}
            name="otp"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            className="text-center font-mono text-xl font-semibold tracking-[.4em] tabular-nums"
            dir="ltr"
            aria-invalid={invalid}
            aria-describedby="otp-hint"
            maxLength={6}
            required
            disabled={locked || expired}
            value={code}
            onChange={(e) => enter(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData('text').normalize('NFKC')
              const pasted = text.match(/(?:^|\D)(\d{3}[ -]?\d{3})(?!\d)/)?.[1] ?? digits(text)
              if (pasted.length >= 6) {
                e.preventDefault()
                enter(pasted)
              }
            }}
          />
          <p id="otp-hint" role="status" className="text-sm text-muted-foreground">
            {expired ? (
              t('验证码已过期，请获取新验证码。', 'Your code expired. Request a new one.')
            ) : preview ? (
              <>
                {t('沙盒验证码', 'Sandbox code')} <strong className="font-mono text-foreground">{preview}</strong>
              </>
            ) : elsewhere ? (
              t(
                '另一页面已请求验证码，请使用最新邮件中的验证码。',
                'A code was requested in another tab. Use the latest code.',
              )
            ) : (
              t(
                '请输入最新邮件中的验证码，5 分钟内有效。',
                'Enter the code from the latest email. It’s valid for 5 minutes.',
              )
            )}
          </p>
        </div>
      )}
      {failure && <Alert tone="danger">{failure}</Alert>}
      <Button
        type="submit"
        disabled={
          locked || !account || (gated && !invite) || (verify ? code.length !== 6 || verifyWait > 0 : seconds > 0)
        }
      >
        {pending ? <Busy /> : verify ? <ArrowRight aria-hidden /> : <Mail aria-hidden />}
        {pending === 'verify'
          ? t('正在验证…', 'Verifying…')
          : pending === 'send'
            ? t('正在发送…', 'Sending…')
            : verify && verifyWait
              ? t(`${verifyWait} 秒后重试`, `Retry in ${verifyWait}s`)
              : verify
                ? t('验证并登录', 'Verify and sign in')
                : expired
                  ? t('获取新验证码', 'Get a new code')
                  : t('发送验证码', 'Send code')}
      </Button>
      {!waiting && (
        <Button
          size="sm"
          variant="ghost"
          disabled={locked || !account}
          onClick={() => {
            setSent(true)
            focusAfterRender.current = 'code'
          }}
        >
          {t('我已有验证码', 'I already have a code')}
        </Button>
      )}
      <p className="text-center text-sm text-muted-foreground">
        {sandbox && t('本地沙盒不会发送邮件。', 'This sandbox does not send email. ')}
        {state.registration === 'invite'
          ? t('已有账户可直接登录，新用户需要邀请码。', 'Existing users can sign in. New users need an invitation.')
          : t('首次验证将自动创建账户。', 'We’ll create an account if you’re new.')}
      </p>
    </form>
  )
}

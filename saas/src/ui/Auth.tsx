// Adapted for MarkGleam. See saas/NOTICE.
import { useEffect, useState } from 'react'
import { useLocation } from '@tanstack/react-router'
import { ArrowRight } from 'lucide-react'
import { appReturn, authSearch } from '../auth-return'
import { enabled, product } from '../product'
import { buttonVariants } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Alert } from '../components/ui/feedback'
import { titleStyle } from '../components/blocks/document-page'
import { AuthSocial } from './AuthSocial'
import { EmailOtp } from './EmailOtp'
import { Link, useNavigate } from './navigation'
import { Send, useUi, values, type Result } from './common'
import { field, textLink, sandboxZh, sandboxEn, unavailableZh, unavailableEn } from './identity-copy'

export function Auth() {
  const {
    t,
    state: { user, registration, data, accountMail, emailOtpEnabled },
    en,
    busy,
    path,
    run,
    go,
    setPreviewUrl,
    notify,
  } = useUi('auth/')
  const register = path === '/sign-up',
    forgot = path === '/forgot-password',
    reset = path === '/reset-password',
    verify = path === '/verify-email'
  const login = !(register || forgot || reset || verify)
  const inviteOnly = register && registration === 'invite'
  const [invite, setInvite] = useState('')
  const [email, setEmail] = useState('')
  const [useCode, setUseCode] = useState(product.emailOtp === true)
  const [otpPending, setOtpPending] = useState(false)
  const canUseCode = (login || register) && emailOtpEnabled && accountMail !== 'unavailable'
  const otp = canUseCode && useCode
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const navigate = useNavigate()
  const search = useLocation({ select: l => l.searchStr })
  const after = authSearch(path, search)
  function signedIn(r: Result) {
    setPreviewUrl(r.previewUrl || '')
    const [to, query] = (after.callbackUrl ?? '/').split('?')
    const external = appReturn(to, en ? 'en' : 'zh')
    if (external) {
      location.assign(external)
      return
    }
    void navigate({ to, search: Object.fromEntries(new URLSearchParams(query)) })
  }
  const title = register
    ? t('创建账户', 'Create account')
    : forgot
      ? t('找回密码', 'Forgot password')
      : reset
        ? t('设置新密码', 'Reset password')
        : verify
          ? t('验证邮箱', 'Verify email')
          : t('登录', 'Log in')
  const [message, set] = useState(''),
    [url, preview] = useState('')
  const query = new URLSearchParams(search)
  const ref = query.get('ref') || undefined,
    token = query.get('token')
  if ((login || register) && user) return (
    <main className="mx-auto my-14 grid w-[min(92%,28rem)] gap-5 rounded-card border border-border bg-card p-6">
      <h1 className={titleStyle}>{t('已登录', 'You’re signed in')}</h1>
      <p className="[overflow-wrap:anywhere]">{user.email}</p>
      {after.callbackUrl
        ? <button className={buttonVariants()} onClick={() => signedIn({})}>{t('继续', 'Continue')}</button>
        : <Link className={buttonVariants()} to="/settings">{t('账户概览', 'Account overview')}</Link>}
    </main>
  )
  if ((verify || reset) && !token?.trim()) return (
    <main className="mx-auto my-14 grid w-[min(92%,28rem)] gap-5 rounded-card border border-border bg-card p-6">
      <h1 className={titleStyle}>{title}</h1>
      <Alert>{t('链接不完整。请打开最新邮件中的完整链接。', 'This link is incomplete. Open the full link in your latest email.')}</Alert>
      {reset && accountMail !== 'unavailable'
        ? <Link className={textLink} to="/forgot-password" search={after}>{t('重新获取重置链接', 'Request a new reset link')}</Link>
        : <Link className={textLink} to="/settings/profile">{t('前往个人资料', 'Go to profile')}</Link>}
    </main>
  )
  const invitationField = <label className={field}>
    {t('邀请码','Invitation code')}
    <Input id="auth-invite" value={invite} onChange={e=>setInvite(e.target.value)} autoComplete="off"
      spellCheck={false} maxLength={128} required disabled={otpPending} />
    <small className="font-normal text-muted-foreground">{t('本站仅接受邀请注册；推广链接不包含注册权限。','An invitation is required. A referral link does not grant access.')}</small>
  </label>
  return (
    <main aria-labelledby="auth-title" className="mx-auto my-[clamp(2rem,7vh,5.5rem)] grid w-[min(92%,28rem)] gap-5 rounded-card border border-border bg-card p-6 shadow-paper sm:p-9">
      <img src="/favicon.svg" alt="" width="40" height="42" />
      <h1 id="auth-title" className={titleStyle}>{title}</h1>
      {inviteOnly && query.get('error') === 'invitation_required' && (
        <Alert tone="danger">{t('首次注册需要有效邀请码。填写后请重新选择登录方式。','A valid invitation is required to create an account. Enter it, then choose a sign-in method again.')}</Alert>
      )}
      {login && query.get('error') === 'cancelled' && (
        <Alert>{t('已取消授权。你可以重新登录或换一种方式。','Sign-in was cancelled. Try again or choose another method.')}</Alert>
      )}
      {login && query.get('error') === 'email_unverified' && (
        <Alert tone="danger">{t('请先在登录服务商处验证邮箱，或使用邮箱验证码。','Verify your email with the provider or sign in with an email code.')}</Alert>
      )}
      {path === '/sign-in' && query.get('error') === 'oauth' && (
        <Alert tone="danger">
          {t('第三方登录未完成。请重试，或用邮箱和密码登录。', 'Third-party sign-in didn’t complete. Try again or log in with your email and password.')}
        </Alert>
      )}
      {register && enabled('billing') && !product.lifetime && (data.signupCredits ?? 0) > 0 && (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {t(
            `注册即送 ${data.signupCredits} 积分，有效期 ${data.signupDays} 天。`,
            `Get ${data.signupCredits} credits, valid for ${data.signupDays} days.`,
          )}
        </p>
      )}
      {(login || register || forgot) && accountMail === 'unavailable' && <Alert>{t(unavailableZh, unavailableEn)}</Alert>}
      {canUseCode && <fieldset className="grid min-w-0 grid-cols-2 gap-1 rounded-control bg-muted p-1" disabled={!ready || busy || otpPending}>
        <legend className="sr-only">{t('邮箱验证方式', 'Email sign-in method')}</legend>
        {[false, true].map(byCode=>
          <label key={String(byCode)} className="relative cursor-pointer">
            <input type="radio" name="email-method" className="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-default" value={byCode ? 'code' : 'password'}
              checked={useCode === byCode} onChange={()=>setUseCode(byCode)} />
            <span className="flex min-h-11 items-center justify-center rounded-md px-1 text-center text-sm font-semibold text-muted-foreground peer-checked:bg-card peer-checked:text-foreground peer-checked:shadow-paper peer-focus-visible:outline-2 peer-focus-visible:outline-ring">
              {byCode ? t('邮箱验证码','Email code') : t('使用密码','Use password')}
            </span>
          </label>
        )}
      </fieldset>}
      {!otp && (register || forgot) && accountMail === 'sandbox' && <Alert>{t(sandboxZh, sandboxEn)}</Alert>}
      {otp ? <EmailOtp key={path} register={register} email={email} onEmail={setEmail} invite={invite.trim()}
        invitationField={invitationField} referral={ref} onPending={setOtpPending} onSignedIn={()=>signedIn({})} />
      : forgot && accountMail === 'unavailable' ? null : message ? (
        <>
          <Alert>{message}</Alert>
          {url && (
            <a className={buttonVariants({ variant: 'outline' })} href={url}>
              {t('预览重置邮件', 'Preview reset link')}
            </a>
          )}
        </>
      ) : (
        <form
          className="grid gap-4"
          method="post"
          onSubmit={(e) => {
            const fields = values(e)
            if (verify || reset)
              return void run(verify ? 'auth/verify' : 'auth/reset', { ...fields, token }, () => {
                notify(t('操作成功', 'Done'))
                setPreviewUrl('')
                go(verify ? '/settings/profile' : '/sign-in')
              })
            if (forgot)
              return void run('auth/forgot', fields, (r) => {
                set(accountMail === 'sandbox'
                  ? t('可用的重置链接会显示在这里。', 'Any available reset link appears here.')
                  : t('已处理请求。符合条件的账户可能会收到重置邮件。', 'Request processed. Eligible accounts may receive a reset email.'))
                preview(accountMail === 'sandbox' ? r.previewUrl || '' : '')
              })
            if(inviteOnly && !invite.trim())return
            void run(register ? 'auth/register' : 'auth/login',
              { ...fields, ref, ...(inviteOnly && { invite:invite.trim() }) }, signedIn)
          }}
        >
          {inviteOnly && invitationField}
          {register && (
            <label className={field}>
              {t('昵称', 'Name')}
              <Input name="name" autoComplete="name" required maxLength={60} />
            </label>
          )}
          {!reset && !verify && (
            <label className={field}>
              {t('邮箱', 'Email')}
              <Input type="email" name="email" autoComplete="email" required placeholder="name@example.com"
                defaultValue={email} onChange={e=>setEmail(e.target.value)} />
            </label>
          )}
          {!forgot && !verify && (
            <label className={field}>
              {t('密码', 'Password')}
              <Input
                type="password"
                name="password"
                autoComplete={login ? 'current-password' : 'new-password'}
                minLength={10}
                maxLength={128}
                placeholder={login ? undefined : t('至少 10 个字符', '10 or more characters')}
                required
              />
            </label>
          )}
          {login && accountMail !== 'unavailable' && (
            <Link className={textLink} to="/forgot-password" search={after}>
              {t('忘记密码？', 'Forgot password?')}
            </Link>
          )}
          <Send operation="auth/" disabled={!ready}>
            {forgot ? (accountMail === 'sandbox' ? t('预览重置链接', 'Preview reset link') : t('请求重置链接', 'Request reset link')) : title}
            <ArrowRight />
          </Send>
        </form>
      )}
      {(login || register) && <AuthSocial disabled={otpPending} key={otp ? 'otp' : 'password'} callbackUrl={after.callbackUrl} register={register} invite={inviteOnly ? invite : ''} onSignedIn={signedIn}/> }
      {!verify && (
        <Link className="justify-self-center rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-accent-foreground hover:underline" to={login ? '/sign-up' : '/sign-in'} search={after}>
          {login ? registration === 'invite' ? t('首次注册？使用邀请码', 'Create an account with an invitation') : t('没有账户？免费注册', 'Create a free account') : t('已有账户？登录', 'Back to login')}
        </Link>
      )}
    </main>
  )
}

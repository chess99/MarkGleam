import { authSearch } from '../auth-return'
import { AvatarEditor } from './AvatarEditor'
import { lazy, useEffect, useState } from 'react'
import { enabled, product } from '../product'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { ArrowRight, Check } from 'lucide-react'
import { Button, buttonVariants } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Alert, Badge } from '../components/ui/feedback'
import { paperStyle, titleStyle } from '../components/blocks/document-page'
import { useHistoryPage, Empty, Layout, Send, stamp, useUi, values, type Result } from './common'
import { AuthSocial } from './AuthSocial'

const Support = lazy(() => import('./Support').then(m => ({ default: m.Support }))) // @only support
const Keys = lazy(() => import('./Keys').then(m => ({ default: m.Keys }))) // @only agents
const Rewards = lazy(() => import('./Rewards').then(m => ({ default: m.Rewards }))) // @only affiliate

const unavailableZh = '本站暂未启用账户邮件。已有且未过期的链接仍可使用；如需帮助，请联系站点管理员。'
const unavailableEn = 'Account email is unavailable. Existing valid links still work. Contact the site administrator if you need help.'
const sandboxZh = '沙盒仅提供本地链接，不会发送邮件。'
const sandboxEn = 'Sandbox only provides local links. No email is sent.'

const field = 'grid gap-1.5 text-sm font-semibold [&_input]:font-normal'
const heading = 'text-lg leading-snug font-bold tracking-tight'
const textLink = 'w-fit rounded-sm font-semibold text-accent-foreground underline-offset-4 hover:underline'
const panel = paperStyle + ' grid content-start gap-5'

export function Auth() {
  const {
    t,
    state: { registration, data, accountMail },
    en,
    path,
    run,
    go,
    setPreviewUrl,
    notify,
  } = useUi()
  const register = path === '/register',
    forgot = path === '/forgot',
    reset = path === '/reset',
    verify = path === '/verify'
  const login = !(register || forgot || reset || verify)
  const inviteOnly = register && registration === 'invite'
  const [invite, setInvite] = useState('')
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const navigate = useNavigate()
  const search = useLocation({ select: l => l.searchStr })
  const after = authSearch(path, search)
  function signedIn(r: Result) {
    setPreviewUrl(r.previewUrl || '')
    const [to, query] = (after.callbackUrl ?? '/').split('?')
    if (product.externalApp && (to === '/' || to === '/pricing')) {
      location.assign(product.externalApp[to === '/' ? 'home' : 'pricing'][en ? 1 : 0])
      return
    }
    void navigate({ to, search: Object.fromEntries(new URLSearchParams(query)) })
  }
  const [otpEmail, setOtpEmail] = useState('')
  const [previewCode, setPreviewCode] = useState('')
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
  return (
    <main aria-labelledby="auth-title" className="mx-auto my-[clamp(2rem,7vh,5.5rem)] grid w-[min(92%,28rem)] gap-5 rounded-card border border-border bg-card p-6 shadow-paper sm:p-9">
      <img src="/tenon.svg" alt="" width="40" height="42" />
      <h1 id="auth-title" className={titleStyle}>{title}</h1>
      {path === '/login' && query.get('error') === 'oauth' && (
        <Alert tone="danger">
          {t('第三方登录未完成。请重试，或用邮箱和密码登录。', 'Third-party sign-in didn’t complete. Try again or log in with your email and password.')}
        </Alert>
      )}
      {/* @module billing */}
      {register && enabled('billing') && data.signupCredits > 0 && (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {t(
            `注册即送 ${data.signupCredits} 积分，有效期 ${data.signupDays} 天。`,
            `Get ${data.signupCredits} credits, valid for ${data.signupDays} days.`,
          )}
        </p>
      )}
      {/* @end */}
      {(login || register || forgot) && accountMail === 'unavailable' && <Alert>{t(unavailableZh, unavailableEn)}</Alert>}
      {(register || forgot) && accountMail === 'sandbox' && <Alert>{t(sandboxZh, sandboxEn)}</Alert>}
      {forgot && accountMail === 'unavailable' ? null : message ? (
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
                go(verify ? '/settings' : '/login')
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
          {inviteOnly && <label className={field}>
            {t('邀请码','Invitation code')}
            <Input value={invite} onChange={e=>setInvite(e.target.value)} autoComplete="off" spellCheck={false} maxLength={128} required />
            <small className="font-normal text-muted-foreground">{t('本站仅接受邀请注册；推广链接不包含注册权限。','An invitation is required. A referral link does not grant access.')}</small>
          </label>}
          {register && (
            <label className={field}>
              {t('昵称', 'Name')}
              <Input name="name" autoComplete="name" required maxLength={60} />
            </label>
          )}
          {!reset && !verify && (
            <label className={field}>
              {t('邮箱', 'Email')}
              <Input type="email" name="email" autoComplete="email" required placeholder="name@example.com" />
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
                placeholder={t('至少 10 个字符', '10 or more characters')}
                required
              />
            </label>
          )}
          {login && accountMail !== 'unavailable' && (
            <Link className={textLink} to="/forgot">
              {t('忘记密码？', 'Forgot password?')}
            </Link>
          )}
          <Send disabled={!ready}>
            {forgot ? (accountMail === 'sandbox' ? t('预览重置链接', 'Preview reset link') : t('请求重置链接', 'Request reset link')) : title}
            <ArrowRight />
          </Send>
        </form>
      )}
      {(login || register) && product.emailOtp && accountMail !== 'unavailable' && (
        <details className="rounded-control border border-border p-4">
          <summary className="cursor-pointer font-semibold">{t('邮箱验证码登录','Sign in with an email code')}</summary>
          <form method="post" className="mt-3 grid gap-3" onSubmit={e=>{
            const fields=values(e)
            if (otpEmail) void run('auth/otp/verify',{email:otpEmail,otp:fields.otp,invite:invite || undefined},signedIn)
            else void run('auth/otp/send',{email:fields.email},r=>{
              setOtpEmail(fields.email)
              setPreviewCode(r.previewCode ?? '')
            })
          }}>
            <label className={field}>{t('邮箱地址','Email address')}
              <Input required name="email" type="email" autoComplete="email" readOnly={!!otpEmail} />
            </label>
            {otpEmail && <>
              <label className={field}>{t('6 位验证码，5 分钟内有效','6-digit code, valid for 5 minutes')}
                <Input required name="otp" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code"/>
              </label>
              {previewCode && <small>{t('本机沙盒验证码','Local sandbox code')} · {previewCode}</small>}
              <Button type="button" variant="outline" onClick={()=>setOtpEmail('')}>{t('重新发送或更换邮箱','Resend or change email')}</Button>
            </>}
            <Send disabled={!ready || (inviteOnly && !invite)}>{otpEmail ? t('验证并登录','Verify and sign in') : t('发送验证码','Send code')}</Send>
          </form>
        </details>
      )}
      {(login || register) && <AuthSocial callbackUrl={after.callbackUrl} register={register} invite={inviteOnly ? invite : ''} onSignedIn={signedIn}/> }
      {!verify && (
        <Link className="justify-self-center rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-accent-foreground hover:underline" to={login ? '/register' : '/login'} search={after}>
          {login ? t('没有账户？免费注册', 'Create a free account') : t('已有账户？登录', 'Back to login')}
        </Link>
      )}
    </main>
  )
}

export function Account() {
  const {
    state: { user, account, accountMail },
    busy,
    run,
    t,
    path,
    previewUrl,
    setPreviewUrl,
    notify,
  } = useUi()
  const u = user!
  if (path === '/support') return <Support /> // @only support
  if (path === '/keys') return <Keys /> // @only agents
  if (path === '/rewards') return <Rewards /> // @only affiliate
  if (path === '/inbox') return <Inbox />
  if (path === '/account') return <AccountOverview />
  return (
    <Layout title={t('账户设置', 'Account')}>
      <div className="grid items-start gap-5 md:grid-cols-2">
        <section className={panel}>
          <div className="grid gap-1">
            <h2 className={heading}>{t('个人资料', 'Profile')}</h2>
            <p className="break-all text-muted-foreground">{u.email}</p>
          </div>
          <AvatarEditor />
          {u.verified ? (
            <Badge tone="success" className="gap-1">
              <Check aria-hidden="true" className="size-4" />
              {t('邮箱已验证', 'Verified')}
            </Badge>
          ) : accountMail === 'unavailable' ? (
            <Alert>{t(unavailableZh, unavailableEn)}</Alert>
          ) : (
            <>
              {accountMail === 'sandbox' && <Alert>{t(sandboxZh, sandboxEn)}</Alert>}
              <Button variant="outline" className="justify-self-start" disabled={busy}
                onClick={() =>
                  run('auth/resend', {}, (r) => {
                    setPreviewUrl(r.previewUrl || '')
                    notify(r.mailAccepted === false
                      ? t('本次未能签发验证链接。之前尚未过期的链接仍可使用。', 'No new link was issued. An earlier unexpired link can still be used.')
                      : accountMail === 'sandbox'
                      ? t('已请求本地验证链接', 'Local verification link requested')
                      : t('已请求验证邮件，尚未确认送达', 'Verification requested. Delivery is not confirmed.'))
                  })
                }
              >
                {accountMail === 'sandbox' ? t('生成本地验证链接', 'Generate local verification link') : t('请求验证邮件', 'Request verification email')}
              </Button>
              {accountMail === 'sandbox' && previewUrl && <a className={textLink} href={previewUrl}>{t('打开验证链接', 'Open verification link')}</a>}
            </>
          )}
          <form className="grid gap-4 border-t border-border pt-4" onSubmit={(e) => run('account.update', values(e))}>
            <label className={field}>
              {t('昵称', 'Name')}
              <Input autoComplete="name" required maxLength={60} name="name" defaultValue={u.name} />
            </label>
            <Send>{t('保存', 'Save')}</Send>
          </form>
        </section>
        <section className={panel}>
          <h2 className={heading}>{t('已绑定的登录方式', 'Connected sign-in methods')}</h2>
          <ul className="grid gap-2">
            {product.emailOtp && accountMail!=='unavailable' && <li>{t('邮箱验证码','Email code')}</li>}
            {account?.hasPassword && <li>{t('邮箱与密码', 'Email and password')}</li>}
            {account?.providers.map(provider => <li key={provider}>{provider === 'github' ? 'GitHub' : 'Google'}</li>)}
          </ul>
        </section>
        {account?.hasPassword ? <form
          method="post"
          className={panel}
          onSubmit={(e) => {
            const form = e.currentTarget
            void run('account.password', values(e), () => {
              form.reset()
              notify(t('密码已更新', 'Password updated'))
            })
          }}
        >
          <h2 className={heading}>{t('账户密码', 'Account password')}</h2>
          <label className={field}>
            {t('当前密码', 'Current password')}
            <Input name="password" type="password" autoComplete="current-password" required />
          </label>
          <label className={field}>
            {t('新密码', 'New password')}
            <Input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
            />
          </label>
          <Send>{t('修改密码', 'Update password')}</Send>
        </form> : account && <section className={panel}>
          <h2 className={heading}>{t('账户密码', 'Account password')}</h2>
          <p>{t('你使用第三方账户登录，尚未设置本站密码。', 'You sign in with a connected account and haven’t set a password here.')}</p>
          {accountMail === 'unavailable' ? <Alert>{t(unavailableZh, unavailableEn)}</Alert> :
            <Link className={textLink} to="/forgot">{t('通过邮箱设置初始密码', 'Set your first password by email')}</Link>}
        </section>}
      </div>
    </Layout>
  )
}

function AccountOverview() {
  const { state:{user, data, account, accountMail}, t } = useUi()
  const u = user!
  const count = (account?.providers.length ?? 0) + Number(!!account?.hasPassword) + Number(!!product.emailOtp && accountMail!=='unavailable')
  return <Layout title={t('账户概览','Account overview')}>
    <section className={panel}>
      <h2 className={heading}>{u.name}</h2>
      <p className="break-all">{u.email}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt>{t('邮箱状态','Email status')}</dt><dd>{u.verified ? t('已验证','Verified') : t('未验证','Unverified')}</dd>
        <dt>{t('登录方式','Sign-in methods')}</dt><dd>{count}</dd>
      </dl>
      <Link className={textLink} to="/settings">{t('管理个人资料与登录方式','Manage profile and sign-in methods')}</Link>
    </section>
    {/* @module billing */}
    {enabled('billing') && <section className={panel}>
      <h2 className={heading}>{product.lifetime ? t('会员权益','Membership') : t('账单与积分','Billing and credits')}</h2>
      {product.lifetime
        ? <p>{data.lifetimeOrder?.status==='paid' ? t('永久版已开通','Lifetime access') : data.membership?.status==='active' ? data.membership.name : t('免费版','Free')}</p>
        : <p>{t('可用积分','Available credits')}: {data.balance}</p>}
      <Link className={textLink} to="/billing">{t('查看账单','View billing')}</Link>
    </section>}
    {/* @end */}
    <Link className={textLink} to="/inbox">{t('查看通知与近期活动','View notifications and recent activity')}</Link>
  </Layout>
}

function Inbox() {
  const { run, t, busy, en } = useUi()
  const notes = useHistoryPage('notifications', t('通知', 'Inbox'))
  const timeline = useHistoryPage('timeline', t('操作记录', 'Activity'))
  return (
    <Layout title={t('通知', 'Inbox')}
      action={<Button variant="outline" disabled={busy} onClick={() => run('notification.read')}>{t('全部已读', 'Mark all read')}</Button>}>
      <section className={paperStyle} aria-label={t('通知', 'Inbox')}>
        <ul className="divide-y divide-border">
          {notes.items.map(n => <li key={n.id} className="grid gap-2 py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex min-w-0 items-center gap-2 font-semibold">
                {!n.read && <><span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-mark" /><span className="sr-only">{t('未读：', 'Unread: ')}</span></>}
                {n.title}
              </h2>
              <time dateTime={new Date(n.createdAt).toISOString()} className="text-xs text-muted-foreground">{stamp(n.createdAt)}</time>
            </div>
            {n.body && <p className="whitespace-pre-wrap text-muted-foreground">{n.body}</p>}
          </li>)}
        </ul>
        {!notes.items.length && !notes.loading && <Empty>{t('暂时没有通知。', 'No notifications yet.')}</Empty>}
        {notes.pager}
      </section>
      <section className={panel}>
        <h2 className={heading}>{t('操作记录', 'Activity')}</h2>
        <ul className="divide-y divide-border">
          {timeline.items.map(event => <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0" key={event.id}>
            <span>
              <span className={event.context?.kind.endsWith('.failed') || event.context?.kind.endsWith('.refunded') ? 'text-red-700 dark:text-red-300' :
                event.context?.kind.endsWith('.paid') || event.context?.kind.endsWith('.succeeded') ? 'text-emerald-700 dark:text-emerald-300' : ''}>{event.body}</span>
              {event.context && <code className="block text-xs text-muted-foreground">{event.context.kind}</code>}
              {/* @module billing */}
              {event.context?.kind.startsWith('order.') && event.context.resourceId && <a className="block text-sm underline" href={(en?'':'/zh')+'/billing?order='+encodeURIComponent(event.context.resourceId)}>{t('查看订单','View order')}</a>}
              {event.context?.kind.startsWith('credits.') && <a className="block text-sm underline" href={(en?'':'/zh')+'/billing#credit-history'}>{t('查看积分','View credits')}</a>}
              {/* @end */}
              {/* @module support */}
              {event.context?.kind.startsWith('ticket.') && event.context.resourceId && <a className="block text-sm underline" href={(en?'':'/zh')+'/support?ticket='+encodeURIComponent(event.context.resourceId)}>{t('查看工单','View ticket')}</a>}
              {/* @end */}
            </span>
            <time dateTime={new Date(event.createdAt).toISOString()} className="text-xs text-muted-foreground">{stamp(event.createdAt)}</time>
          </li>)}
        </ul>
        {!timeline.items.length && !timeline.loading && <Empty>{t('暂时没有操作记录。', 'No activity yet.')}</Empty>}
        {timeline.pager}
      </section>
    </Layout>
  )
}

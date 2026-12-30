import { useState } from 'react'
import { useConfirmation } from '../components/ui/confirmation'
import { ArrowUpRight, Bell, Check, CircleDollarSign, ShieldCheck } from 'lucide-react'
import { enabled, product } from '../product'
import { Button, buttonVariants } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Alert, Badge } from '../components/ui/feedback'
import { paperStyle } from '../components/blocks/document-page'
import { AvatarEditor } from './AvatarEditor'
import { SettingsLayout as Layout } from './SettingsLayout'
import { useHistoryPage, date, Empty, Send, stamp, useUi, values } from './common'
import { Link } from './navigation'
import { field, textLink, sandboxZh, sandboxEn, unavailableZh, unavailableEn } from './identity-copy'

const heading = 'text-lg leading-snug font-bold tracking-tight'
const panel = paperStyle + ' grid content-start gap-5'

export function AccountSettings() {
  const {
    state: { user, accountMail, uploads },
    busy,
    run,
    t,
    previewUrl,
    setPreviewUrl,
    notify,
  } = useUi('auth/resend', 'account.update')
  const u = user!
  const [draft, setDraft] = useState<string>()
  const name = draft ?? u.name
  return (
    <Layout title={t('个人资料', 'Profile')}>
      <div className="grid max-w-2xl gap-5">
        <section className={panel}>
          <div className="grid gap-1">
            <h2 className={heading + ' break-all'}>{u.name}</h2>
            <p className="break-all text-muted-foreground">{u.email}</p>
          </div>
          {uploads?.avatars && <AvatarEditor />}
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
          <form className="grid gap-4 border-t border-border pt-4" onSubmit={(e) => {
            e.preventDefault()
            const next = name.trim()
            if (!next || next === u.name || busy) return
            void run('account.update', { name: next }, () => {
              setDraft(undefined)
              notify(t('昵称已更新', 'Name updated'))
            })
          }}>
            <label className={field}>
              {t('昵称', 'Name')}
              <Input autoComplete="name" required maxLength={60} name="name" value={name}
                onChange={e => setDraft(e.target.value)} disabled={busy} />
            </label>
            <div><Send operation="account.update" disabled={busy || !name.trim() || name.trim() === u.name}>{t('保存', 'Save')}</Send></div>
          </form>
        </section>
        <Link to="/settings/security" className={textLink}>{t('管理登录方式和密码', 'Manage sign-in methods and password')}</Link>
      </div>
    </Layout>
  )
}

function useSignInMethods() {
  const { state: { account, accountMail, emailOtpEnabled }, t } = useUi()
  return [
    ...(account?.hasPassword ? [t('邮箱与密码', 'Email and password')] : []),
    ...(emailOtpEnabled && accountMail !== 'unavailable' ? [t('邮箱验证码','Email code')] : []),
    ...(account?.providers ?? []).map(provider => provider === 'github' ? 'GitHub' : 'Google'),
  ]
}

export function Security() {
  const { state: {account, accountMail}, t, run, notify } = useUi()
  const methods = useSignInMethods()
  return (
    <Layout title={t('登录与安全','Security')}>
      <div className="grid max-w-2xl gap-5">
        <section className={panel}>
          <h2 className={heading}>{t('已绑定的登录方式', 'Connected sign-in methods')}</h2>
          {methods.length ? <ul className="grid gap-2">
            {methods.map(method => <li key={method}>{method}</li>)}
          </ul> : <Alert>{t('当前没有可用的登录方式。请在退出前联系支持。', 'No sign-in methods are available. Contact support before signing out.')}</Alert>}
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
          <p className="text-sm text-muted-foreground">{t(
            '新密码需 10 至 128 个字符。修改后，其他设备需要重新登录。',
            'Use 10–128 characters. Other devices will need to sign in again.'
          )}</p>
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
          <Send operation="account.password">{t('修改密码', 'Update password')}</Send>
        </form> : account && <section className={panel}>
          <h2 className={heading}>{t('账户密码', 'Account password')}</h2>
          <p>{t('你还没有设置账户密码。', 'You haven’t set a password yet.')}</p>
          {accountMail === 'unavailable' ? <Alert>{t(unavailableZh, unavailableEn)}</Alert> :
            <Link className={textLink} to="/forgot-password">{t('通过邮箱设置初始密码', 'Set your first password by email')}</Link>}
        </section>}
        {product.selfServiceDeletion && <DeleteAccount />}
      </div>
    </Layout>
  )
}

function DeleteAccount() {
  const {state:{user,permissions}, t, en, run, busy} = useUi('auth/delete')
  const [email, setEmail] = useState('')
  const ask = useConfirmation()
  if (!user || user.role === 'admin' || permissions?.length) return null
  return <details className={paperStyle}>
    <summary className="cursor-pointer font-semibold text-destructive">{t('删除账户','Delete account')}</summary>
    <form className="mt-4 grid gap-4" onSubmit={async e=>{
      e.preventDefault()
      if (busy || email.trim().toLowerCase()!==user.email) return
      if (await ask(t('永久删除账户并退出所有会话？此操作无法撤销。','Permanently delete this account and end all sessions? This cannot be undone.')))
        await run('auth/delete',{email:email.trim()},()=>location.replace(product.externalApp?.home[en ? 1 : 0] ?? (en ? '/' : '/zh/')))
    }}>
      <p className="text-muted-foreground">{t(
        '账户及会员权益将永久删除，交易和审计记录会保留。删除账户不会自动退款。请在登录后 15 分钟内输入当前邮箱确认。',
        'Your account and benefits will be permanently deleted. Transaction and audit records are retained. Deletion does not issue a refund. Enter your email within 15 minutes of signing in.'
      )}</p>
      <label className={field}>{t('确认邮箱','Confirm email')}
        <Input value={email} onChange={event=>setEmail(event.target.value)} type="email" autoComplete="off" required />
      </label>
      <Button type="submit" variant="destructive" disabled={busy || email.trim().toLowerCase()!==user.email}>
        {t('删除账户','Delete account')}
      </Button>
    </form>
  </details>
}

export function AccountOverview() {
  const { state:{user, data, uploads}, t } = useUi()
  const methods = useSignInMethods()
  if (!user) return null
  const lifetime = data.entitlement === 'lifetime'
  const active = data.subscription?.status === 'active' || data.subscription?.status === 'canceled'
    ? data.subscription : undefined
  const member = data.membership?.status === 'active' && (!product.lifetime || data.membership.planId === product.lifetime.id) ? data.membership : undefined
  const item = paperStyle + ' flex flex-col items-start gap-4'
  const icon = 'size-5 shrink-0 text-accent-foreground'
  const more = 'inline-flex items-center gap-1.5 text-sm font-semibold text-accent-foreground hover:underline'
  return <Layout title={t('账户概览','Account overview')}>
    <section className={paperStyle + ' flex flex-wrap items-center justify-between gap-5'}>
      <div className="flex min-w-0 items-center gap-4">
        {uploads?.avatars && user.avatarId ? <img src={'/api/account/avatar/'+user.avatarId} alt="" className="size-14 shrink-0 rounded-full object-cover" />
          : <span className="grid size-14 shrink-0 place-items-center rounded-full bg-foreground text-2xl font-bold text-card" aria-hidden>
            {Array.from(user.name)[0]?.toUpperCase()}
          </span>}
        <div className="grid min-w-0 gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={heading+' break-all'}>{user.name}</h2>
            <Badge tone={user.verified ? 'success' : 'neutral'}>{user.verified ? t('邮箱已验证','Verified email') : t('邮箱未验证','Unverified email')}</Badge>
          </div>
          <p className="text-sm break-all text-muted-foreground">{user.email}</p>
        </div>
      </div>
      <Link className={buttonVariants({variant:'outline'})} to="/settings/profile">{t('编辑个人资料','Edit profile')}</Link>
    </section>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-5">
      {enabled('billing') && <section className={item}>
        <h2 className={heading+' flex items-center gap-2'}><CircleDollarSign className={icon} aria-hidden />
          {product.lifetime ? t('会员权益','Membership') : t('账单与积分','Billing and credits')}
        </h2>
        {product.lifetime ? <strong className="text-2xl font-bold">
          {lifetime ? t('永久版已开通','Lifetime access') : member?.name ?? t('免费版','Free')}
        </strong> : <p className="flex flex-wrap items-baseline gap-2 text-sm text-muted-foreground">
          <strong className="text-3xl font-bold tabular-nums text-foreground">{data.balance}</strong>
          {t('可用积分','Available credits')}
        </p>}
        {!lifetime && active && <p className="text-sm text-muted-foreground">
          {t('订阅有效期至','Subscription valid until')} {date(active.expiresAt)}
        </p>}
        {!lifetime && member && member.expiresAt !== null && <p className="text-sm text-muted-foreground">
          {!product.lifetime && member.name + ' · '}{t('有效期至','Valid until')} {date(member.expiresAt)}
        </p>}
        <div className="mt-auto flex flex-wrap gap-x-5 gap-y-2">
          <Link className={more} to="/settings/billing">{t('查看账单','View billing')}<ArrowUpRight className="size-4" aria-hidden /></Link>
          {!product.lifetime && <Link className={more} to="/settings/credits">{t('查看积分明细','View credit history')}</Link>}
        </div>
      </section>}
      <section className={item}>
        <h2 className={heading+' flex items-center gap-2'}><ShieldCheck aria-hidden className={icon} />{t('登录方式','Sign-in methods')}</h2>
        <ul className="grid gap-1.5 text-sm">
          {methods.map(method=><li key={method} className="flex items-center gap-2">
            <Check aria-hidden className="size-4 text-success" />{method}
          </li>)}
        </ul>
        {!methods.length && <p className="text-sm text-muted-foreground">{t('当前没有可用的登录方式。请联系支持。','No sign-in methods are currently available. Contact support.')}</p>}
        <Link className={more+' mt-auto'} to="/settings/security">{t('管理登录方式和密码','Manage sign-in methods and password')}<ArrowUpRight className="size-4" aria-hidden /></Link>
      </section>
    </div>
    <Link className={paperStyle+' flex items-center gap-3 hover:border-mark'} to="/settings/inbox">
      <Bell className={icon} aria-hidden />
      <span className="grow font-semibold">{t('查看通知与近期活动','View notifications and recent activity')}</span>
      {data.unread && <Badge tone="accent" className="shrink-0 whitespace-nowrap">{t('有未读通知','Unread')}</Badge>}
      <ArrowUpRight className="size-4" aria-hidden />
    </Link>
  </Layout>
}

export function Inbox() {
  const { run, t, busy, state: { data } } = useUi('notification.read')
  const notes = useHistoryPage('notifications', t('通知', 'Inbox'))
  const timeline = useHistoryPage('timeline', t('操作记录', 'Activity'))
  return (
    <Layout title={t('通知', 'Inbox')}
      action={(data.unread || data.hasMore.notifications) &&
        <Button variant="outline" disabled={busy} onClick={() => run('notification.read')}>{t('全部标为已读', 'Mark all read')}</Button>}>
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
              {enabled('billing') && event.context?.kind.startsWith('order.') && event.context.resourceId && <Link className="block text-sm underline" to="/settings/payments" search={{ order: event.context.resourceId }}>{t('查看订单','View order')}</Link>}
              {enabled('billing') && !product.lifetime && event.context?.kind.startsWith('credits.') && <Link className="block text-sm underline" to="/settings/credits">{t('查看积分','View credits')}</Link>}
              {enabled('billing') && /^(membership|trial|subscription|redemption)\./.test(event.context?.kind ?? '') && <Link className="block text-sm underline" to="/settings/billing">{t('查看会员权益','View benefits')}</Link>}
              {enabled('support') && event.context?.kind.startsWith('ticket.') && event.context.resourceId && <Link className="block text-sm underline" to="/settings/tickets" search={{ ticket: event.context.resourceId }}>{t('查看工单','View ticket')}</Link>}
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

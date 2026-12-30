import { localize } from '../lib/copy'
import { amountLabel, pricingUrlWithReturn, isBatchEditor, pricingLocaleFor } from '../config/pricing'
import { Bell, Gift, Headphones, LayoutDashboard, LogOut, ReceiptText, Settings, Share2, ShieldCheck, UserRound } from 'lucide-react'
import product from '../../saas/src/product.json'
import { useState } from 'react'
import {
  accountPath,
  formatMembershipDate,
  signOut,
} from '../lib/account'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { LoginModal } from './LoginModal'
import { Modal } from './Modal'

export function AccountMenu() {
  const locale = useAppStore((s) => s.locale)
  const l = localize(locale)
  const { access, user, pro, loading, failed, socialIssue, sessionChanged } = useAccount()
  const [returnIssue, setReturnIssue] = useState(socialIssue)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => {
    setOpen(false)
    setReturnIssue(undefined)
    setError('')
  }
  const end = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await signOut()
      useAppStore.getState().setProPreviewSuppressed(true)
      close()
      await sessionChanged()
    } catch {
      setError(l('退出登录失败，请重试。', 'Could not sign out. Try again.', 'ログアウトできませんでした。もう一度お試しください。'))
    } finally {
      setBusy(false)
    }
  }
  const order = access?.order
  const label = loading
    ? l('正在确认账号', 'Checking account', 'アカウントを確認中')
    : failed
      ? l('重试连接', 'Reconnect', '再接続')
      : user
        ? user.name || user.email
        : l('登录', 'Sign in', 'ログイン')
  const lifetime = access?.entitlement === 'lifetime'
  const expires = !lifetime && pro ? access?.membership?.expiresAt : undefined
  return (
    <>
      <button
        className="account-trigger"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-busy={loading}
        disabled={loading}
        type="button"
        onClick={() => setOpen(true)}
      >
        {user?.avatarId ? (
          <img src={'/api/account/avatar/' + user.avatarId} alt="" />
        ) : (
          <UserRound size={17} />
        )}
        <span>{loading ? '…' : label}</span>
      </button>
      {(open || (returnIssue && !user)) &&
        !loading &&
        (!user ? (
          <LoginModal onClose={close} initialIssue={returnIssue} />
        ) : (
          <Modal
            title={l('账号与会员', 'Account & membership', 'アカウントと会員')}
            onClose={close}
            closeLabel={l('关闭', 'Close', '閉じる')}
            compact
          >
            <div className="account-panel">
              <div className="account-identity">
                {user.name && <strong>{user.name}</strong>}
                <span>{user.email}</span>
              </div>
              <div className="account-membership">
                <b>
                  {lifetime
                    ? l('PRO 永久版', 'PRO Lifetime', 'PRO 買い切り版')
                    : pro
                      ? 'PRO'
                      : l('免费版', 'Free', '無料版')}
                </b>
                {expires && (
                  <span>
                    {l('有效期至', 'Valid until', '有効期限')}{' '}
                    {formatMembershipDate(expires, locale)}
                  </span>
                )}
              </div>
              {order && order.status === 'pending' && (
                <div className="order-detail">
                  <strong>
                    {order.paymentProcessing
                      ? l('付款处理中', 'Payment processing', '処理中')
                      : l('待付款', 'Pending', '未払い')}{' '}
                    · {order.currency} {amountLabel(order.amount)}
                  </strong>
                  <span>
                    {order.paymentProvider && order.paymentProvider + ' · '}
                    {formatMembershipDate(order.createdAt, locale)}
                  </span>
                  <code>{order.id}</code>
                </div>
              )}
              {!lifetime && !pricingLocaleFor(location.pathname) && (
                <a
                  href={pricingUrlWithReturn(locale, location.pathname)}
                  target={isBatchEditor(location.pathname) ? '_blank' : undefined}
                  rel="noopener"
                >
                  {order?.status === 'pending'
                    ? l('查看付款状态', 'Check payment status', 'お支払い状況を確認')
                    : l('查看定价与权益', 'View pricing and benefits', '価格と特典を見る')}
                </a>
              )}
              {access?.site?.notice && (
                <p>{locale === 'zh-CN' ? access.site.notice.zh : access.site.notice.en}</p>
              )}
              {locale === 'ja' && <small>アカウント管理ページは英語で表示されます。</small>}
              <nav className="account-links">
                <a href={accountPath(locale, '/settings')}>
                  <Settings size={16} />{l('账号设置', 'Account settings', 'アカウント設定')}
                </a>
                <a href={accountPath(locale, '/settings/security')}>
                  <ShieldCheck size={16} />{l('登录与安全', 'Security', 'ログインとセキュリティ')}
                </a>
                <a href={accountPath(locale, '/settings/inbox')}>
                  <Bell size={16} />{l('通知', 'Inbox', 'お知らせ')}
                </a>
                {product.features.includes('billing') && <a href={accountPath(locale, '/settings/payments')}>
                  <ReceiptText size={16} />{l('订单记录', 'Payment history', '注文履歴')}
                </a>}
                {product.features.includes('redeem') && <a href={accountPath(locale, '/settings/redeem')}>
                  <Gift size={16} />{l('兑换码', 'Redeem a code', 'コードを使う')}
                </a>}
                {product.features.includes('support') && <a href={accountPath(locale, '/settings/tickets')}>
                  <Headphones size={16} />{l('支持工单', 'Support', 'サポート')}
                </a>}
                {product.features.includes('affiliate') && <a href={accountPath(locale, '/settings/affiliates')}>
                  <Share2 size={16} />{l('邀请奖励', 'Referrals', '紹介プログラム')}
                </a>}
                {access?.operator && (
                  <a className="account-admin" href={accountPath(locale, '/admin')}>
                    <LayoutDashboard size={16} />{l('管理后台', 'Admin', '管理画面')}
                  </a>
                )}
              </nav>
              <button type="button" disabled={busy} onClick={() => void end()}>
                <LogOut size={16} />
                {l('退出登录', 'Sign out', 'ログアウト')}
              </button>
              {error && <small role="alert">{error}</small>}
            </div>
          </Modal>
        ))}
    </>
  )
}

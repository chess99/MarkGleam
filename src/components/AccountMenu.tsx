import { localize } from '../lib/copy'
import { pricingPath, offer } from '../config/pricing'
import { LogOut, UserRound } from 'lucide-react'
import { useState } from 'react'
import { deleteAccount, formatMembershipDate, signOut } from '../lib/account'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { LoginModal } from './LoginModal'
import { Modal } from './Modal'

export function AccountMenu() {
  const locale = useAppStore((state) => state.locale)
  const { user, membership, refresh, order, operator, checkout, notice, loading } = useAccount()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [email, setEmail] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(false)
  const close = () => {
    setOpen(false)
    setConfirming(false)
    setEmail('')
    setDeleteError(false)
  }
  const [loginOpen, setLoginOpen] = useState(() =>
    new URLSearchParams(location.search).has('authError'),
  )
  const zh = locale === 'zh-CN'
  const ja = locale === 'ja'
  const label = user ? user.name || user.email : zh ? '登录' : ja ? 'ログイン' : 'Sign in'
  const l = localize(locale)

  if (!user)
    return (
      <>
        <button
          className="account-trigger"
          aria-label={label}
          aria-busy={loading}
          disabled={loading}
          type="button"
          onClick={() => setLoginOpen(true)}
        >
          <UserRound size={17} />
          <span>{label}</span>
        </button>
        {loginOpen && <LoginModal onClose={() => setLoginOpen(false)} />}
      </>
    )

  const handleSignOut = async () => {
    try {
      await signOut()
      await refresh()
      setOpen(false)
    } catch {
      window.alert(
        zh
          ? '退出失败，请稍后重试。'
          : ja
            ? 'ログアウトできませんでした。もう一度お試しください。'
            : 'Sign out failed. Please try again.',
      )
    }
  }
  const matched = email.trim().toLowerCase() === user.email.toLowerCase()
  const handleDelete = async () => {
    if (!matched || deleting) return
    setDeleting(true)
    setDeleteError(false)
    try {
      await deleteAccount(email)
      close()
      await refresh()
    } catch {
      setDeleteError(true)
    } finally {
      setDeleting(false)
    }
  }
  const pending = order?.status === 'pending'
  const prefix = zh ? '/zh' : ''
  return (
    <>
      <button
        className="account-trigger"
        aria-label={label}
        type="button"
        onClick={() => setOpen(true)}
      >
        {user.avatarId ? (
          <img src={'/api/account/avatar/' + user.avatarId} alt="" />
        ) : (
          <UserRound size={17} />
        )}
        <span>{label || user.email}</span>
      </button>
      {open && (
        <Modal
          title={zh ? '账号与会员' : ja ? 'アカウントと会員' : 'Account & membership'}
          onClose={close}
          closeLabel={zh ? '关闭' : ja ? '閉じる' : 'Close'}
          compact
        >
          <div className="account-panel">
            {user.name && <strong>{user.name}</strong>}
            <span>{user.email}</span>
            <div className="account-membership">
              <b>
                {membership?.plan === 'pro'
                  ? membership.expiresAt
                    ? 'PRO'
                    : zh
                      ? 'PRO 永久版'
                      : ja
                        ? 'PRO 買い切り版'
                        : 'PRO Lifetime'
                  : zh
                    ? '免费版'
                    : ja
                      ? '無料'
                      : 'Free'}
              </b>
              {membership?.expiresAt ? (
                <span>
                  {zh ? '有效期至' : ja ? '有効期限' : 'Valid until'}{' '}
                  {formatMembershipDate(membership.expiresAt, locale)}
                </span>
              ) : null}
            </div>
            {order && (
              <div className="order-detail">
                <strong>
                  {zh ? '最近的订单' : ja ? '直近の注文' : 'Latest order'} · {order.currency}{' '}
                  {offer(order.amount).price}
                </strong>
                <span>
                  {order.paymentProvider ??
                    (checkout === 'sandbox'
                      ? l('本机沙盒', 'Sandbox', 'サンドボックス')
                      : 'Creem')}{' '}
                  · {formatMembershipDate(order.createdAt, locale)}
                </span>
                <span>
                  {order.status === 'paid'
                    ? l('已付款', 'Paid', '支払い済み')
                    : order.status === 'refunded'
                      ? l('已退款', 'Refunded', '返金済み')
                      : order.paymentProcessing
                        ? l('付款核对中', 'Confirming payment', '決済確認中')
                        : order.status === 'canceled'
                          ? l('已取消', 'Canceled', 'キャンセル済み')
                          : l('待付款', 'Pending', '未払い')}
                </span>
                <code>{order.id}</code>
              </div>
            )}
            {notice && <p>{zh ? notice.zh : notice.en}</p>}
            {ja && <small>アカウント管理ページは英語で表示されます。</small>}
            <nav className="account-links">
              <a href={prefix + '/billing'}>
                {l('订单与兑换码', 'Orders & codes', '注文とコード')}
              </a>
              <a href={prefix + '/settings'}>{l('账号设置', 'Settings', 'アカウント設定')}</a>
              <a href={prefix + '/support'}>{l('客服工单', 'Support', 'サポート')}</a>
              <a href={prefix + '/inbox'}>{l('站内通知', 'Inbox', 'お知らせ')}</a>
              <a href={prefix + '/rewards'}>{l('推广与佣金', 'Referrals', '紹介プログラム')}</a>
              {operator && (
                <a href={prefix + '/admin'}>{l('管理后台', 'Administration', '管理画面')}</a>
              )}
            </nav>
            <a href={pricingPath(locale)}>
              {zh ? '查看定价与权益' : ja ? '価格と特典を見る' : 'View pricing and benefits'}
            </a>
            <button type="button" onClick={handleSignOut}>
              <LogOut size={16} />
              {zh ? '退出登录' : ja ? 'ログアウト' : 'Sign out'}
            </button>
            {!operator &&
              (confirming ? (
                <form
                  className="otp-form delete-check"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void handleDelete()
                  }}
                >
                  <p>
                    {l(
                      '删除账号后将永久失去 PRO 权益，不会自动退款。文档仍保存在本机。为处理退款和对账，订单将解除账号关联后保留。',
                      'Deletion permanently removes PRO and does not issue a refund. Local documents stay on this device. Order records are retained without the account link for refunds and reconciliation.',
                      '削除すると PRO の権利は失われ、自動返金されません。文書は端末に残ります。返金と照合のため、アカウントとの紐付けを解除して注文記録を保持します。',
                    )}
                  </p>
                  {pending ? (
                    <a href={pricingPath(locale)}>
                      {l(
                        '请先确认付款状态或取消待付款订单',
                        'Check or cancel the pending order first',
                        '先に注文状況を確認するかキャンセルしてください',
                      )}
                    </a>
                  ) : (
                    <>
                      <label>
                        {l(
                          '输入当前账号邮箱确认',
                          'Type your account email to confirm',
                          '確認のためメールアドレスを入力',
                        )}
                        <input
                          required
                          type="email"
                          autoComplete="off"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                      </label>
                      <button type="submit" className="danger" disabled={!matched || deleting}>
                        {l('永久删除账号', 'Permanently delete account', 'アカウントを完全に削除')}
                      </button>
                    </>
                  )}
                  {deleteError && (
                    <small role="alert">
                      {l(
                        '请处理未完成的订单或提现，重新登录后在 15 分钟内重试。',
                        'Resolve pending orders or payouts, then sign in again and retry within 15 minutes.',
                        '未処理の注文や出金を確認し、再ログイン後15分以内にお試しください。',
                      )}
                    </small>
                  )}
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => {
                      setEmail('')
                      setDeleteError(false)
                      setConfirming(false)
                    }}
                  >
                    {l('保留账号', 'Keep account', 'アカウントを残す')}
                  </button>
                </form>
              ) : (
                <button type="button" className="danger" onClick={() => setConfirming(true)}>
                  {l('删除账号', 'Delete account', 'アカウントを削除')}
                </button>
              ))}
          </div>
        </Modal>
      )}
    </>
  )
}

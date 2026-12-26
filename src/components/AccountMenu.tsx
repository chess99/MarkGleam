import { localize } from '../lib/copy'
import { amountLabel, pricingPath } from '../config/pricing'
import { LogOut, Trash2, UserRound } from 'lucide-react'
import { useState } from 'react'
import {
  accountPath,
  deleteAccount,
  formatMembershipDate,
  RequestError,
  signOut,
} from '../lib/account'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { LoginModal } from './LoginModal'
import { Modal } from './Modal'

export function AccountMenu() {
  const locale = useAppStore((s) => s.locale)
  const l = localize(locale)
  const { access, user, pro, sessionChanged } = useAccount()
  const [open, setOpen] = useState(() => new URLSearchParams(location.search).has('authError'))
  const [confirming, setConfirming] = useState(false)
  const [address, setAddress] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => {
    setOpen(false)
    setConfirming(false)
    setAddress('')
    setError('')
  }
  const end = async (remove: boolean) => {
    setBusy(true)
    setError('')
    try {
      if (remove) await deleteAccount(address.trim())
      else await signOut()
      close()
      await sessionChanged()
    } catch (err) {
      setError(
        err instanceof RequestError && err.status === 409
          ? l(
              '请先处理待付订单或有效订阅。',
              'Resolve pending orders or subscriptions first.',
              '未払いの注文や契約を先に確認してください。',
            )
          : l(
              '操作失败，请重新登录后再试。',
              'Sign in again and retry.',
              '再度ログインしてお試しください。',
            ),
      )
    } finally {
      setBusy(false)
    }
  }
  const status = {
    paid: l('已付款', 'Paid', '支払い済み'),
    refunded: l('已退款', 'Refunded', '返金済み'),
    canceled: l('已取消', 'Canceled', 'キャンセル済み'),
    pending: l('待付款', 'Pending', '未払い'),
  }
  const order = access?.order
  const label = user ? user.name || user.email : l('登录', 'Sign in', 'ログイン')
  const lifetime = access?.entitlement === 'lifetime'
  const expires = !lifetime && pro ? access?.membership?.expiresAt : undefined
  return (
    <>
      <button
        className="account-trigger"
        aria-label={label}
        type="button"
        onClick={() => setOpen(true)}
      >
        <UserRound size={17} />
        <span>{label}</span>
      </button>
      {open &&
        (!user ? (
          <LoginModal onClose={close} />
        ) : (
          <Modal
            title={l('账号与会员', 'Account & membership', 'アカウントと会員')}
            onClose={close}
            closeLabel={l('关闭', 'Close', '閉じる')}
            compact
          >
            <div className="account-panel">
              {user.name && <strong>{user.name}</strong>}
              <span>{user.email}</span>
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
              {order && (
                <div className="order-detail">
                  <strong>
                    {status[order.status]} · {order.currency}{' '}
                    {amountLabel(order.amount, order.currency)}
                  </strong>
                  <span>
                    {order.paymentProvider && order.paymentProvider + ' · '}
                    {formatMembershipDate(order.createdAt, locale)}
                  </span>
                  <code>{order.id}</code>
                </div>
              )}
              {!lifetime && (
                <a href={pricingPath(locale)}>
                  {l('查看定价与权益', 'View pricing and benefits', '価格と特典を見る')}
                </a>
              )}
              <a href={accountPath(locale, '/settings')}>
                {l('账号设置', 'Account settings', 'アカウント設定')}
              </a>
              <a href={accountPath(locale, '/settings/payments')}>
                {l('订单记录', 'Payment history', '注文履歴')}
              </a>
              <a href={accountPath(locale, '/settings/redeem')}>
                {l('兑换会员', 'Redeem a code', 'コードを使う')}
              </a>
              {access?.operator && (
                <a href={accountPath(locale, '/admin')}>{l('管理后台', 'Admin', '管理画面')}</a>
              )}
              <button type="button" disabled={busy} onClick={() => void end(false)}>
                <LogOut size={16} />
                {l('退出登录', 'Sign out', 'ログアウト')}
              </button>
              {access?.selfServiceDeletion &&
                !access.operator &&
                (confirming ? (
                  <form
                    className="otp-form"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void end(true)
                    }}
                  >
                    <p>
                      {l(
                        '删除后将失去账号和会员权益，无法恢复。本机文档保留，订单不会自动退款。',
                        'Your account and PRO access will be lost permanently. Local files stay on this device. Deletion does not issue a refund.',
                        'アカウントと会員特典は復元できません。端末の文書は残り、自動返金は行われません。',
                      )}
                    </p>
                    <label>
                      {l(
                        '输入账号邮箱确认',
                        'Enter your account email to confirm',
                        'メールアドレスを入力して確認',
                      )}
                      <input
                        type="email"
                        required
                        value={address}
                        onChange={(event) => setAddress(event.target.value)}
                      />
                    </label>
                    <button
                      className="danger"
                      disabled={busy || address.trim().toLowerCase() !== user.email}
                    >
                      {l('永久删除账号', 'Permanently delete account', 'アカウントを完全に削除')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setConfirming(false)
                        setAddress('')
                        setError('')
                      }}
                    >
                      {l('取消', 'Cancel', 'キャンセル')}
                    </button>
                  </form>
                ) : (
                  <button type="button" className="danger" onClick={() => setConfirming(true)}>
                    <Trash2 size={16} />
                    {l('删除账号', 'Delete account', 'アカウントを削除')}
                  </button>
                ))}
              {error && <small role="alert">{error}</small>}
            </div>
          </Modal>
        ))}
    </>
  )
}

import { Check, RefreshCw } from 'lucide-react'
import { useEffectEvent, useEffect, useMemo, useRef, useState } from 'react'
import { homePath, offer, pricingPath, type Provider } from '../config/pricing'
import { formatMembershipDate, RequestError } from '../lib/account'
import {
  cancelCheckout,
  checkoutOptions,
  pendingOrder,
  startCheckout,
  verifyCheckout,
} from '../lib/checkout'
import { trackEvent } from '../lib/analytics'
import { localize } from '../lib/copy'
import type { Locale } from '../types'
import { useAccount } from './AccountProvider'
import { LoginModal } from './LoginModal'
import { Modal } from './Modal'

export function Payment({ locale }: { locale: Locale }) {
  const l = useMemo(() => localize(locale), [locale])
  const { access, user, loading, failed, refresh, sessionChanged } = useAccount()
  const [login, setLogin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [qr, setQr] = useState<{ orderId: string; src: string }>()
  const [error, setError] = useState('')
  const [processing, setProcessing] = useState('')
  const [query] = useState(() => new URLSearchParams(location.search))
  const checked = useRef('')
  const attempt = useRef<{ quote: string; key: string } | null>(null)
  const pending = pendingOrder(access)
  const orderId = pending?.id
  const provider = pending?.paymentProvider
  const qrExpires = qr && qr.orderId === orderId ? pending?.paymentExpiresAt : undefined
  const returning = !!orderId && query.get('checkout') === orderId
  const check = async () => {
    setError('')
    setBusy(true)
    try {
      if (orderId && provider && !access?.sandbox) {
        const result = await verifyCheckout(orderId)
        setProcessing(['processing', 'paid-awaiting-notice'].includes(result.status) ? orderId : '')
      }
      await refresh()
    } catch {
      setError(
        l(
          '暂时无法确认付款，请稍后刷新。',
          'Could not confirm payment. Refresh again shortly.',
          '支払いを確認できません。しばらくしてから更新してください。',
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  const checkOnReturn = useEffectEvent(check)

  useEffect(() => {
    if (!returning || !orderId || checked.current === orderId) return
    checked.current = orderId
    void checkOnReturn()
  }, [returning, orderId])
  useEffect(() => {
    if (!orderId) return
    let attempts = 0
    let disposed = false
    const poll = async () => {
      if (!document.hidden) await refresh().catch(() => {})
      if (!disposed && ++attempts < 20) timer = window.setTimeout(poll, 4000)
    }
    let timer = window.setTimeout(poll, 4000)
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [orderId, refresh])

  useEffect(() => {
    if (!qrExpires) return
    const timer = window.setTimeout(
      () => {
        setQr(undefined)
        setError(
          l(
            '二维码已过期，请先刷新付款状态。',
            'This QR code expired. Check the payment status first.',
            'QRコードの期限が切れました。お支払い状況を確認してください。',
          ),
        )
        void refresh().catch(() => {})
      },
      Math.max(0, qrExpires - Date.now()),
    )
    return () => window.clearTimeout(timer)
  }, [qrExpires, refresh, l])

  if (loading) return <p role="status">…</p>
  if (!access || failed)
    return (
      <div className="payment-actions">
        <p role="alert">
          {l('无法读取账号状态', 'Unable to load your account', 'アカウントを取得できません')}
        </p>
        <button className="asset-button" onClick={() => void check()} disabled={busy}>
          {l('重试', 'Retry', '再試行')}
        </button>
      </div>
    )
  if (access.entitlement === 'lifetime')
    return (
      <div className="payment-actions">
        <strong className="active-plan" role="status">
          <Check size={16} />
          {l('已开通 PRO 永久版', 'PRO Lifetime is active', 'PRO 買い切り版を利用中')}
        </strong>
        <a className="primary-button" href={homePath(locale)}>
          {l('开始创作', 'Open editor', 'エディターへ')}
        </a>
      </div>
    )

  const { currency, price, channels } = checkoutOptions(access, locale)
  const confirming = pending && (pending.paymentProcessing || processing === pending.id)
  const paused = access.salesPaused || !access.plan
  const pay = async (method: Provider) => {
    setBusy(true)
    setError('')
    try {
      const quote = JSON.stringify([user?.id, access.plan, pending?.id])
      if (attempt.current?.quote !== quote) attempt.current = { quote, key: crypto.randomUUID() }
      trackEvent('begin_checkout', { provider: method, currency })
      const session = await startCheckout(access, method, locale, attempt.current.key)
      attempt.current = null
      if (session.url) {
        location.assign(session.url)
        return
      }
      if (session.qr) setQr({ orderId: session.orderId, src: session.qr })
      await sessionChanged()
    } catch (err) {
      // 网络中断可能发生在建单之后，先重读本人订单，避免再次提交。
      await refresh().catch(() => {})
      setError(
        err instanceof RequestError && err.status === 409
          ? l(
              '订单或价格已变化。请重新核对金额和订单状态。',
              'Your order or quote changed. Check the amount and status.',
              '注文または金額が変更されました。内容をご確認ください。',
            )
          : l(
              '暂时无法打开收银台，请刷新状态后重试。',
              'Could not open checkout. Refresh the status and try again.',
              '決済画面を開けません。状態を更新して再度お試しください。',
            ),
      )
    } finally {
      setBusy(false)
    }
  }
  const cancel = async () => {
    if (!orderId) return
    setBusy(true)
    setError('')
    try {
      const result = await cancelCheckout(orderId)
      await sessionChanged()
      if (result.status !== 'canceled' && result.status !== 'paid') throw new Error('Pending')
      attempt.current = null
    } catch {
      setError(
        l(
          '尚未确认关单，请刷新付款状态。',
          'Cancellation not confirmed. Refresh the status.',
          'キャンセルを確認できません。状態を更新してください。',
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  const labels: Record<Provider, string> = {
    stripe: l('购买', 'Pay', '購入'),
    alipay: '支付宝',
    wechat: '微信支付',
    sandbox: l('模拟支付', 'Simulate payment', 'テスト決済'),
  }
  return (
    <div className="payment-actions">
      {access.membership?.status === 'active' && (
        <small>
          {l('现有 PRO 有效期至', 'Current PRO expires', '現在の PRO 有効期限')}{' '}
          {formatMembershipDate(access.membership.expiresAt, locale)}
        </small>
      )}
      {pending && (
        <>
          <p role="status">
            {returning && query.has('cancel')
              ? l(
                  '已离开收银台，订单仍可继续付款。',
                  'You left checkout. You can resume this order.',
                  '決済画面を閉じました。注文の支払いを再開できます。',
                )
              : l(
                  '等待付款确认。已付款请勿重复支付。',
                  'Waiting for confirmation. If you paid, do not pay again.',
                  '入金確認中です。支払い済みの場合は再度支払わないでください。',
                )}{' '}
            {currency} {price}
          </p>
          <small>
            {l('订单号', 'Order ID', '注文番号')} · <code>{pending.id}</code>
          </small>
        </>
      )}
      {access.order?.status === 'refunded' && (
        <small>
          {l('上笔订单已全额退款', 'Last order refunded', '前回の注文は返金されました')}
        </small>
      )}
      {confirming ? null : paused ? (
        <p>{l('暂时停止销售', 'Sales are paused', '現在販売を停止しています')}</p>
      ) : !channels.length ? (
        <p>
          {l(
            '此支付方式暂不可用。',
            'Checkout is currently unavailable.',
            '現在、決済は利用できません。',
          )}{' '}
          {!provider && currency === 'CNY' && access.checkouts.includes('stripe') && (
            <a href={pricingPath('en')}>使用美元支付 · USD {offer('en', access).price}</a>
          )}
        </p>
      ) : !user ? (
        <button className="primary-button" onClick={() => setLogin(true)}>
          {l('登录后购买', 'Sign in to purchase', 'ログインして購入')}
        </button>
      ) : (
        channels.map((method) => (
          <button
            key={method}
            disabled={busy}
            className="primary-button"
            onClick={() => void pay(method)}
          >
            {busy
              ? '…'
              : (pending?.paymentProvider
                  ? l('继续付款', 'Resume checkout', '支払いを再開')
                  : labels[method]) +
                ' ' +
                price}
          </button>
        ))
      )}
      {access.sandbox && (
        <small>
          {l(
            '本地沙盒，不会扣款。',
            'Local sandbox. No charge.',
            'テスト環境です。請求は発生しません。',
          )}
        </small>
      )}
      {(pending || error) && (
        <button className="asset-button" disabled={busy} onClick={() => void check()}>
          <RefreshCw size={14} />
          {l('刷新状态', 'Refresh status', '状態を更新')}
        </button>
      )}
      {pending && !confirming && (!provider || provider === 'stripe') && (
        <button className="asset-button" disabled={busy} onClick={() => void cancel()}>
          {l('取消待付订单', 'Cancel unpaid order', '未払い注文をキャンセル')}
        </button>
      )}
      {error && <small role="alert">{error}</small>}
      {login && <LoginModal onClose={() => setLogin(false)} />}
      {qr && qr.orderId === orderId && (
        <Modal
          title={l('微信扫码支付', 'Scan with WeChat', 'WeChat でスキャン')}
          closeLabel={l('关闭', 'Close', '閉じる')}
          compact
          onClose={() => setQr(undefined)}
        >
          <div className="wechat-code">
            <img
              width="245"
              height="245"
              src={qr.src}
              alt={l('微信支付二维码', 'WeChat Pay QR code', 'WeChat Pay QRコード')}
            />
            <strong>MarkGleam PRO · CNY {price}</strong>
            <button className="asset-button" disabled={busy} onClick={() => void check()}>
              <RefreshCw size={14} />
              {l('刷新状态', 'Refresh status', '状態を更新')}
            </button>
            {error && <small role="alert">{error}</small>}
          </div>
        </Modal>
      )}
    </div>
  )
}

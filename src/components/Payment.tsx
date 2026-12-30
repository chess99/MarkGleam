import { Check, RefreshCw } from 'lucide-react'
import { useEffectEvent, useEffect, useMemo, useRef, useState } from 'react'
import { clearReturnPath, isBatchEditor, readReturnPath } from '../config/pricing'
import pricing from '../data/pricing.json'
import { formatMembershipDate, RequestError } from '../lib/account'
import {
  cancelCheckout,
  quotePromotion,
  type Promotion,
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
import { PRODUCT } from '../config/product'
import { Modal } from './Modal'

export function Payment({ locale, initialPaused }: { locale: Locale; initialPaused?: boolean }) {
  const l = useMemo(() => localize(locale), [locale])
  const { access, user, loading, failed, refresh, sessionChanged } = useAccount()
  const [login, setLogin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [cancelId, setCancelId] = useState('')
  const [promo, setPromo] = useState<Promotion>()
  const [promoCode, setPromoCode] = useState('')
  const [error, setError] = useState('')
  const [query] = useState(() => new URLSearchParams(typeof location === 'undefined' ? '' : location.search))
  const checked = useRef('')
  const attempt = useRef<{ quote: string; key: string } | null>(null)
  const pending = pendingOrder(access)
  const orderId = pending?.id
  const provider = pending?.paymentProvider
  const returning = !!orderId && query.get('checkout') === orderId
  const check = async () => {
    setError('')
    setBusy(true)
    try {
      if (orderId && provider && !access?.sandbox) {
        await verifyCheckout(orderId)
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
    if ((!returning && provider !== 'creem') || !orderId || checked.current === orderId) return
    checked.current = orderId
    void checkOnReturn()
  }, [returning, provider, orderId])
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

  if (loading) return (
    <div className="payment-actions" role="status" aria-busy="true">
      <p data-sales-paused="" hidden={!initialPaused}>{pricing.salesPaused[locale]}</p>
      <span hidden={initialPaused}>{l('正在确认账号…', 'Checking account…', 'アカウントを確認中…')}</span>
    </div>
  )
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
        {isBatchEditor(readReturnPath(locale)) && (
          <p>{l(
            '请返回原来的批量编辑标签页继续导出。已选文件保留在那个标签页中。',
            'Return to the original batch editor tab to export your selected files.',
            '選択したファイルは元の一括編集タブにあります。そのタブに戻って書き出してください。',
          )}</p>
        )}
        <a
          className="primary-button"
          href={readReturnPath(locale)}
          onClick={() => clearReturnPath()}
        >
          {l('开始创作', 'Open editor', 'エディターへ')}
        </a>
      </div>
    )

  const { currency, price, channel, applied } = checkoutOptions(access, promo)
  const { plan } = access
  const confirming = pending?.paymentProcessing
  const paused = access.salesPaused || !access.plan
  const stalePromo = !!promo && !pending && !applied
  const pay = async () => {
    if (!channel || !user) return
    setBusy(true)
    setError('')
    try {
      const quote = JSON.stringify([user?.id, plan, pending?.id, applied])
      if (attempt.current?.quote !== quote) attempt.current = { quote, key: crypto.randomUUID() }
      if (channel !== 'sandbox') trackEvent('begin_checkout', { provider: channel, currency })
      const session = await startCheckout(access, locale, attempt.current.key, applied)
      attempt.current = null
      if (session.url) {
        location.assign(session.url)
        return
      }
      setPromo(undefined)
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
    if (!orderId || provider || confirming) return
    setCancelId('')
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
  return (
    <div className="payment-actions">
      {access.membership?.status === 'active' && access.membership.expiresAt !== null && (
        <small>
          {l('现有 PRO 有效期至', 'Current PRO expires', '現在の PRO 有効期限')}{' '}
          {formatMembershipDate(access.membership.expiresAt, locale)}
        </small>
      )}
      {pending && (
        <>
          <p role="status">
            {confirming
              ? l(
                  '正在核对付款，请勿重复支付。',
                  'Waiting for payment confirmation. Please do not pay again.',
                  '入金確認中です。再度のお支払いは不要です。',
                )
              : returning && query.has('cancel')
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
      {user && plan && !pending && channel && (
        <details className="promo-offer">
          <summary>{l('有优惠码？', 'Have a promo code?', 'プロモーションコードを使う')}</summary>
          <form
            method="post"
            onSubmit={async (e) => {
              e.preventDefault()
              setBusy(true)
              setError('')
              setPromo(undefined)
              try {
                const quote = await quotePromotion(plan.id, promoCode)
                if (quote.listPrice !== plan.price) {
                  await refresh()
                  throw new Error('Quote changed')
                }
                setPromo(quote)
              } catch {
                setError(
                  l(
                    '优惠码无效、已过期或价格已变化。',
                    'The code is invalid, expired or the price changed.',
                    'コードが無効、期限切れ、または価格が変更されました。',
                  ),
                )
              } finally {
                setBusy(false)
              }
            }}
          >
            <input
              required
              maxLength={32}
              value={promoCode}
              disabled={busy}
              aria-label={l('优惠码', 'Promo code', 'コード')}
              placeholder={l('输入优惠码', 'Enter promo code', 'コードを入力')}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setPromoCode(e.target.value)
                setPromo(undefined)
                setError('')
              }}
            />
            <button className="asset-button" disabled={busy || !promoCode.trim()}>
              {l('应用', 'Apply', '適用')}
            </button>
          </form>
          {stalePromo && (
            <small role="alert">
              {l(
                '价格已更新，请重新应用优惠码或清空输入。',
                'Price updated. Apply your code again or clear it.',
                '価格が変更されました。コードを再適用するか削除してください。',
              )}
            </small>
          )}
          {applied && (
            <small role="status">
              {l('优惠后', 'Discounted price', '割引後')} · USD {price}
            </small>
          )}
        </details>
      )}
      {confirming ? (
        <a href={'mailto:' + PRODUCT.supportEmail}>{PRODUCT.supportEmail}</a>
      ) : paused ? (
        <p role="status">{pricing.salesPaused[locale]}</p>
      ) : !channel ? (
        <p>
          {l(
            '此支付方式暂不可用。',
            'Checkout is currently unavailable.',
            '現在、決済は利用できません。',
          )}{' '}
        </p>
      ) : !user ? (
        <button className="primary-button" onClick={() => setLogin(true)}>
          {l('登录后购买', 'Sign in to purchase', 'ログインして購入')}
        </button>
      ) : (
        <button disabled={busy || stalePromo} className="primary-button" onClick={() => void pay()}>
          {busy
            ? '…'
            : channel === 'sandbox'
              ? l('模拟支付', 'Simulate payment', 'テスト決済')
              : pending
                ? l('继续付款', 'Resume checkout', '支払いを再開')
                : l('购买', 'Pay', '購入')}{' '}
          {!busy && price}
        </button>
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
      {pending && !confirming && !provider && (
        <button className="asset-button" disabled={busy} onClick={() => setCancelId(pending.id)}>
          {l('取消待付款订单', 'Cancel unpaid order', '未払い注文をキャンセル')}
        </button>
      )}
      {error && <small role="alert">{error}</small>}
      {login && <LoginModal locale={locale} onClose={() => setLogin(false)} />}
      {pending && !provider && !confirming && cancelId === pending.id && (
        <Modal
          title={l(
            '取消待付款订单？',
            'Cancel unpaid order?',
            '未払いの注文をキャンセルしますか？',
          )}
          closeLabel={l('关闭', 'Close', '閉じる')}
          compact
          onClose={() => setCancelId('')}
        >
          <div className="payment-actions">
            <p>
              {l(
                '取消后可以按照最新价格重新下单。',
                'After cancellation you can order again at the current price.',
                'キャンセル後は現在の価格で注文し直せます。',
              )}
            </p>
            <button className="asset-button" disabled={busy} onClick={() => setCancelId('')}>
              {l('保留订单', 'Keep order', '注文を残す')}
            </button>
            <button className="primary-button" disabled={busy} onClick={() => void cancel()}>
              {busy ? '…' : l('确认取消', 'Confirm cancellation', 'キャンセルを確定')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

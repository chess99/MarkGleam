import policy from '../data/policies.json'
import { CreatorShowcase } from './CreatorShowcase'
import { PolicyLinks } from './PolicyPage'
import { ArrowLeft, Check, Sun, Moon, RefreshCw } from 'lucide-react'
import { useEffect, useState, useMemo, useCallback, useRef } from 'react'
import { offer, pricingPath, type Provider } from '../config/pricing'
import pricing from '../data/pricing.json'
import {
  formatMembershipDate,
  startCheckout,
  checkOrder,
  checkoutMode,
  RequestError,
} from '../lib/account'
import { trackEvent } from '../lib/analytics'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import type { Locale } from '../types'
import { useAccount } from './AccountProvider'
import { AccountMenu } from './AccountMenu'
import { BrandMark } from './BrandMark'
import { LanguageSelect } from './LanguageSelect'
import { LoginModal } from './LoginModal'
import { Modal } from './Modal'

function Payment({ locale, home }: { locale: Locale; home: string }) {
  const l = useMemo(() => localize(locale), [locale])
  const { config, user, membership, loading, failed, order, refresh } = useAccount()
  const [login, setLogin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [qr, setQr] = useState<{ orderId: string; src: string }>()
  const [cancelId, setCancelId] = useState('')
  const [waiting, setWaiting] = useState('')
  const [paused, setPaused] = useState('')
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [query] = useState(() => new URLSearchParams(location.search))
  const checked = useRef('')
  const check = useCallback(
    async (cancel = false) => {
      setBusy(true)
      setError('')
      try {
        if (order?.status === 'pending' || order?.status === 'confirming') {
          const status = (await checkOrder(order, cancel)).status
          setWaiting(status === 'awaiting-notice' ? order.id : '')
          setPaused('')
        }
        await refresh()
      } catch (e) {
        setError(
          (cancel
            ? l(
                '未能取消订单，请先核对支付状态。',
                'Could not cancel. Check your payment status first.',
                'キャンセルできません。支払い状況をご確認ください。',
              )
            : l(
                '暂时无法确认付款，请稍后刷新。',
                'Could not confirm payment. Refresh again shortly.',
                '支払いを確認できません。しばらくしてから更新してください。',
              )) + (e instanceof RequestError && e.requestId ? ' · ' + e.requestId : ''),
        )
        await refresh().catch(() =>
          setError(l('刷新失败', 'Refresh failed', '更新できませんでした')),
        )
      } finally {
        setBusy(false)
        setCancelId('')
      }
    },
    [order, refresh, l],
  )
  const lifetime = membership?.plan === 'pro' && !membership.expiresAt
  const pending =
    order?.status === 'confirming' || (order?.status === 'pending' && order.expiresAt > now)
  const { currency, price } = offer(locale)
  const channels: Provider[] = currency === 'USD' ? ['creem', 'stripe'] : ['alipay', 'wechat']
  const available = channels.filter(
    (channel) => config.payments[channel] && (!pending || channel === order.provider),
  )
  const returning = query.has('checkout') && !query.has('cancel')
  const watching = pending && user ? order.id : ''
  const paidAwaiting = pending && (waiting === order.id || order.status === 'confirming')
  const differentDevice =
    pending && order.provider !== 'stripe' && order.provider !== 'creem' && order.mode !== checkoutMode()
  const refreshButton = (
    <button className="asset-button" disabled={busy} onClick={() => void check()}>
      <RefreshCw size={14} />
      {l('刷新状态', 'Refresh status', '状態を更新')}
    </button>
  )
  const changeButton = pending && !paidAwaiting && (
    <button
      className="change-order"
      disabled={busy}
      onClick={() => {
        setQr(undefined)
        setCancelId(order.id)
      }}
    >
      {l(
        '取消订单或更换支付方式',
        'Cancel order or switch payment method',
        '注文のキャンセル・支払い方法の変更',
      )}
    </button>
  )
  useEffect(() => {
    if (
      returning &&
      pending &&
      query.get('checkout') === order.id &&
      checked.current !== order.id
    ) {
      checked.current = order.id
      void Promise.resolve().then(() => check())
    }
  }, [check, order, pending, query, returning])
  useEffect(() => {
    if (!watching || !order?.expiresAt || order.status === 'confirming') return
    const expire = window.setTimeout(
      () => {
        setNow(Date.now())
        void refresh().catch(() =>
          setError(l('刷新失败', 'Refresh failed', '更新できませんでした')),
        )
      },
      Math.max(0, order.expiresAt - Date.now()),
    )
    return () => window.clearTimeout(expire)
  }, [watching, order?.expiresAt, order?.status, refresh, l])
  useEffect(() => {
    if (!watching || busy || paused === watching) return
    let attempts = 0
    const timer = window.setInterval(() => {
      if (++attempts >= 20) {
        window.clearInterval(timer)
        setPaused(watching)
      }
      void refresh().catch(() =>
        setError(
          l(
            '刷新失败，请手动核对。',
            'Refresh failed. Check manually.',
            '手動で確認してください。',
          ),
        ),
      )
    }, 4000)
    return () => window.clearInterval(timer)
  }, [watching, refresh, l, busy, paused])
  const pay = async (provider: Provider) => {
    setBusy(true)
    setError('')
    try {
      trackEvent('begin_checkout', { provider, currency })
      const session = await startCheckout(provider, locale)
      if (session.url) {
        window.location.assign(session.url)
        return
      }
      if (session.qr) {
        setQr({ src: session.qr, orderId: session.orderId })
        setPaused('')
        await refresh()
      }
    } catch (e) {
      setError(
        l(
          '暂时无法打开收银台，请刷新状态后重试。',
          'Could not open checkout. Refresh the status and try again.',
          '決済画面を開けません。状態を更新して再度お試しください。',
        ) + (e instanceof RequestError && e.requestId ? ' · ' + e.requestId : ''),
      )
      await refresh().catch(() => setError(l('刷新失败', 'Refresh failed', '更新できませんでした')))
    } finally {
      setBusy(false)
    }
  }
  if (loading) return <p role="status">…</p>
  if (lifetime && !pending)
    return (
      <>
        <strong className="active-plan" role="status">
          <Check size={16} />
          {l('已开通 PRO 永久版', 'PRO Lifetime is active', 'PRO 買い切り版を利用中')}
        </strong>
        <a className="primary-button" href={home}>
          {l('开始创作', 'Open editor', 'エディターへ')}
        </a>
      </>
    )
  return (
    <div className="payment-actions">
      {membership?.expiresAt && (
        <small>
          {l('现有 PRO 有效期至', 'Current PRO expires', '現在の PRO 有効期限')}{' '}
          {formatMembershipDate(membership.expiresAt, locale)}
        </small>
      )}
      {pending && (
        <p role="status">
          {lifetime
            ? l(
                'PRO 已开通，请勿再次付款。请核对剩余订单。',
                'PRO is active. Check the outstanding order and do not pay again.',
                'PRO は有効です。別の注文を確認し、重複して支払わないでください。',
              )
            : paidAwaiting
              ? l(
                  '正在核对付款，请勿重复支付。',
                  'Waiting for payment confirmation. Please do not pay again.',
                  '入金を確認中です。再度のお支払いは不要です。',
                )
              : query.has('cancel') && order.id === query.get('checkout')
                ? l(
                    '结账已取消，可继续付款。',
                    'Checkout canceled. You can resume below.',
                    '決済をキャンセルしました。再開できます。',
                  )
                : l(
                    '等待付款确认。已付款请勿重复支付。',
                    'Waiting for confirmation. If you paid, do not pay again.',
                    '入金確認中です。支払い済みの場合は再度支払わないでください。',
                  )}{' '}
          {order.currency} {order.amount / 100}{' '}
          {!paidAwaiting && (
            <>
              ·{' '}
              {new Date(order.expiresAt).toLocaleTimeString(locale, {
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              {l('到期', 'expiry', 'まで')}
            </>
          )}
        </p>
      )}
      {pending && (
        <small>
          {l('订单号', 'Order ID', '注文番号')} · <code>{order.id}</code>
        </small>
      )}
      {order?.status === 'refunded' && (
        <small>
          {l('上笔订单已全额退款', 'Last order refunded', '前回の注文は返金されました')}
        </small>
      )}
      {failed ? (
        <p role="alert">
          {l('无法读取账号状态', 'Unable to load your account', 'アカウントを取得できません')}
        </p>
      ) : paidAwaiting ? (
        <a href={'mailto:' + policy.email}>{policy.email}</a>
      ) : lifetime ? null : pending && order.currency !== currency ? (
        <a href={pricingPath(order.locale || (order.currency === 'CNY' ? 'zh-CN' : 'en'))}>
          {l('查看待支付订单', 'Resume pending order', '未払いの注文へ')}
        </a>
      ) : differentDevice ? (
        <p>
          {l(
            '这笔订单在另一种设备上创建。换到本机支付前，请先取消原订单。',
            'To pay on this device, cancel the order started on your other device first.',
            'この端末で支払うには別の端末で作成した注文を先にキャンセルしてください。',
          )}
        </p>
      ) : !available.length ? (
        <p>
          {l(
            '人民币支付暂不可用。',
            'USD checkout is currently unavailable.',
            '現在、米ドル決済は利用できません。',
          )}{' '}
          {currency === 'CNY' && (config.payments.creem || config.payments.stripe) && (
            <a href="/en/pricing/">使用美元支付 · USD {offer('en').price}</a>
          )}
        </p>
      ) : !user ? (
        <button className="primary-button" onClick={() => setLogin(true)}>
          {l('登录后购买', 'Sign in to purchase', 'ログインして購入')}
        </button>
      ) : (
        available.map((channel) => (
          <button
            key={channel}
            disabled={busy}
            className="primary-button"
            onClick={() => pay(channel)}
          >
            {busy
              ? '…'
              : pending
                ? l('继续付款', 'Resume checkout', '支払いを再開')
                : channel === 'alipay'
                  ? '支付宝'
                  : channel === 'wechat'
                    ? '微信支付'
                    : available.length > 1 && channel === 'creem'
                      ? 'Creem'
                      : available.length > 1 && channel === 'stripe'
                        ? 'Stripe'
                        : l('购买', 'Pay', '購入')}{' '}
            {!busy && price}
          </button>
        ))
      )}
      {pending && paused === order.id && (
        <small role="status">
          {l(
            '自动查询已暂停，付款后请刷新状态。',
            'Automatic checks paused. Refresh after payment.',
            '自動確認を停止しました。お支払い後に更新してください。',
          )}
        </small>
      )}
      {(pending || failed || error || returning) && refreshButton}
      {changeButton}
      {error && <small role="alert">{error}</small>}
      {login && <LoginModal onClose={() => setLogin(false)} />}
      {pending && cancelId === order.id && (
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
                '如果已经付款，请返回并刷新状态。取消后请关闭旧收银台，勿再使用原链接或二维码。',
                'If you already paid, go back and refresh the status. After cancellation, close the old checkout and discard its link or QR code.',
                'お支払い済みの場合は戻って状態を更新してください。キャンセル後は元の決済画面を閉じ、リンクや QR コードを使用しないでください。',
              )}
            </p>
            <button className="asset-button" disabled={busy} onClick={() => setCancelId('')}>
              {l('保留订单', 'Keep order', '注文を残す')}
            </button>
            <button className="primary-button" disabled={busy} onClick={() => void check(true)}>
              {busy ? '…' : l('确认取消', 'Confirm cancellation', 'キャンセルを確定')}
            </button>
          </div>
        </Modal>
      )}
      {pending && qr?.orderId === order.id && (
        <Modal title="微信扫码支付" closeLabel="关闭" compact onClose={() => setQr(undefined)}>
          <div className="wechat-code">
            {!paidAwaiting && <img width="245" height="245" src={qr.src} alt="微信支付二维码" />}
            <strong>MarkGleam PRO · CNY {price}</strong>
            <p role="status">
              {paidAwaiting
                ? '付款确认中，请勿重复付款。'
                : paused === order.id
                  ? '自动查询已暂停，付款后请刷新状态。'
                  : '付款后会自动确认。'}
            </p>
            {refreshButton}
            {changeButton}
            {error && <small role="alert">{error}</small>}
          </div>
        </Modal>
      )}
    </div>
  )
}

export function PricingPage({
  locale,
  onLocaleChange,
}: {
  locale: Locale
  onLocaleChange: (locale: Locale) => void
}) {
  const l = useMemo(() => localize(locale), [locale])
  const persistLocale = useAppStore((s) => s.setLocale)
  useEffect(() => {
    persistLocale(locale)
  }, [persistLocale, locale])
  const home = locale === 'zh-CN' ? '/' : `/${locale}/`
  const { currency, price, regular } = offer(locale)
  const appearance = useAppStore((s) => s.appearance)
  const setAppearance = useAppStore((s) => s.setAppearance)
  const dark = appearance === 'dark'
  useEffect(() => {
    trackEvent('pricing_view', { locale })
  }, [locale])
  const free = [
    l(
      '不限次数，最高 3× 高清导出',
      'Unlimited exports up to 3×',
      '回数無制限、最大 3 倍の高解像度',
    ),
    l(
      '全部格式、固定分页和批量导出',
      'Every format, fixed pages and batch exports',
      '全形式、固定ページ分割、一括書き出し',
    ),
    l(
      '自定义字体、背景图片和 CSS',
      'Custom fonts, background images and CSS',
      'フォント、背景画像、CSS のカスタマイズ',
    ),
    l('保留 MarkGleam 署名', 'Includes a MarkGleam signature', 'MarkGleam の署名付き'),
  ]
  return (
    <main className="pricing-page">
      <header className="pricing-nav">
        <a href={home} className="brand">
          <BrandMark />
          <strong>MarkGleam</strong>
        </a>
        <div>
          <LanguageSelect locale={locale} onChange={onLocaleChange} />
          <button
            className="icon-button"
            aria-label={l('切换外观', 'Toggle appearance', '外観を切り替え')}
            onClick={() => setAppearance(dark ? 'light' : 'dark')}
          >
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <AccountMenu />
        </div>
      </header>
      <section className="pricing-hero">
        <h1>{pricing.h1[locale]}</h1>
        <p>{pricing.intro[locale]}</p>
      </section>
      <section className="pricing-cards">
        {[false, true].map((pro) => (
          <article key={String(pro)} className={'pricing-card' + (pro ? ' is-pro' : '')}>
            <h2>
              {pro
                ? l('PRO 永久版', 'PRO Lifetime', 'PRO 買い切り版')
                : l('免费版', 'Free', '無料版')}
              {pro && <small>{l('首发早鸟价', 'Launch offer', '発売記念価格')}</small>}
            </h2>
            <div className="pricing-price">
              <strong>{pro ? price : '0'}</strong> {currency} {pro && <del>{regular}</del>}
            </div>
            <ul>
              {(pro ? pricing.schemaFeatures[locale] : free).map((item) => (
                <li key={item}>
                  <Check size={16} />
                  {item}
                </li>
              ))}
            </ul>
            {pro ? (
              <>
                <Payment locale={locale} home={home} />
                <a
                  className="refund-note"
                  href={pricingPath(locale).replace('/pricing/', '/refund-policy/')}
                >
                  {l(
                    '首次购买享 14 天全额退款保障',
                    '14-day money-back guarantee on your first purchase',
                    '初回購入は 14 日間の全額返金保証付き',
                  )}
                </a>
              </>
            ) : (
              <a className="asset-button" href={home}>
                <ArrowLeft size={16} />
                {l('返回编辑器', 'Back to editor', 'エディターに戻る')}
              </a>
            )}
          </article>
        ))}
      </section>
      <CreatorShowcase locale={locale} />
      <section className="pricing-faq">
        <h2>{l('换设备后如何使用？', 'Switching devices?', '別の端末で使うには？')}</h2>
        <p>{pricing.limitations[locale]}</p>
        <details>
          <summary>
            {l('永久版包含哪些功能？', 'What does lifetime access cover?', '買い切り版の対象は？')}
          </summary>
          <p>
            {l(
              '账号可永久使用购买时列明的本地 PRO 功能。将来单独提供的云端或 AI 服务另计。',
              'Lifetime access covers the local PRO features listed at purchase. Future cloud or AI services may be sold separately.',
              '購入時に記載されたローカル PRO 機能を無期限に利用できます。将来のクラウドや AI サービスは別料金となる場合があります。',
            )}
          </p>
        </details>
        <details>
          <summary>
            {l(
              '付款后仍未开通怎么办？',
              'What if PRO is missing after payment?',
              '支払い後も PRO が使えない場合は？',
            )}
          </summary>
          <p>
            {l(
              '请先用购买账号登录，刷新付款状态。仍未开通时，请将账号菜单里的订单号发到',
              'Sign in with the purchase account and refresh the payment status. If you still need help, send the order ID from the account menu to',
              '購入したアカウントでログインし、支払い状況を更新してください。解決しない場合は注文番号を添えてご連絡ください。',
            )}{' '}
            <a href={'mailto:' + policy.email}>{policy.email}</a>
          </p>
        </details>
        <details>
          <summary>{l('可以退款吗？', 'Can I get a refund?', '返金はできますか？')}</summary>
          <p>
            {policy.pages.find((p) => p.id === 'refund')?.sections[locale][0][1]}{' '}
            <a href={pricingPath(locale).replace('/pricing/', '/refund-policy/')}>
              {l('申请方式', 'How to apply', '申請方法')}
            </a>
          </p>
        </details>
        <PolicyLinks locale={locale} />
      </section>
    </main>
  )
}

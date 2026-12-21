import { ArrowLeft, Check, Sun, Moon, RefreshCw } from 'lucide-react'
import { useEffect, useState, useMemo, useCallback, useRef } from 'react'
import { offer, pricingPath, type Provider } from '../config/pricing'
import pricing from '../data/pricing.json'
import { formatMembershipDate, startCheckout, verifyCheckout } from '../lib/account'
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
  const [qr, setQr] = useState('')
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [query] = useState(() => new URLSearchParams(location.search))
  const checked = useRef('')
  const check = useCallback(async () => {
    setError('')
    try {
      if (order?.status === 'pending' && order.provider === 'stripe') await verifyCheckout()
      await refresh()
    } catch {
      setError(
        l(
          '暂时无法确认付款，请稍后刷新。',
          'Could not confirm payment. Refresh again shortly.',
          '支払いを確認できません。しばらくしてから更新してください。',
        ),
      )
    }
  }, [order, refresh, l])
  const lifetime = membership?.plan === 'pro' && !membership.expiresAt
  const pending = order?.status === 'pending' && order.expiresAt > now && !lifetime
  const { currency, price } = offer(locale)
  const channels: Provider[] = currency === 'USD' ? ['stripe'] : ['alipay', 'wechat']
  const available = channels.filter(
    (channel) => config.payments[channel] && (!pending || channel === order.provider),
  )
  const returning = query.has('checkout') && !query.has('cancel')
  const watching = !!user && !lifetime && pending
  useEffect(() => {
    if (
      returning &&
      pending &&
      order.provider === 'stripe' &&
      query.get('checkout') === order.id &&
      checked.current !== order.id
    ) {
      checked.current = order.id
      void Promise.resolve().then(check)
    }
  }, [check, order, pending, query, returning])
  useEffect(() => {
    if (!watching) return
    let attempts = 0
    const timer = window.setInterval(() => {
      setNow(Date.now())
      if (++attempts <= 20)
        void refresh().catch(() =>
          setError(
            l(
              '无法确认付款，请刷新状态。',
              'Could not confirm payment. Refresh the status.',
              '支払い状況を更新してください。',
            ),
          ),
        )
    }, 4000)
    return () => window.clearInterval(timer)
  }, [watching, refresh, l])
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
        setQr(session.qr)
        await refresh()
      }
    } catch {
      setError(
        l(
          '暂时无法打开收银台，请刷新状态后重试。',
          'Could not open checkout. Refresh the status and try again.',
          '決済画面を開けません。状態を更新して再度お試しください。',
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  if (loading) return <p role="status">…</p>
  if (lifetime)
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
          {query.has('cancel')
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
          {order.currency} {order.amount / 100} ·{' '}
          {new Date(order.expiresAt).toLocaleTimeString(locale, {
            hour: '2-digit',
            minute: '2-digit',
          })}{' '}
          {l('到期', 'expiry', 'まで')}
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
      ) : pending && order.currency !== currency ? (
        <a href={pricingPath(order.currency === 'USD' ? 'en' : 'zh-CN')}>
          {l('查看待支付订单', 'Resume pending order', '未払いの注文へ')}
        </a>
      ) : !available.length ? (
        <p>
          {l(
            '人民币支付暂不可用。',
            'USD checkout is currently unavailable.',
            '現在、米ドル決済は利用できません。',
          )}{' '}
          {currency === 'CNY' && config.payments.stripe && (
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
                    : l('购买', 'Pay', '購入')}{' '}
            {!busy && price}
          </button>
        ))
      )}
      {(pending || failed || error || returning) && (
        <button className="asset-button" onClick={() => void check()}>
          <RefreshCw size={14} />
          {l('刷新状态', 'Refresh status', '状態を更新')}
        </button>
      )}
      {error && <small role="alert">{error}</small>}
      {login && <LoginModal onClose={() => setLogin(false)} />}
      {qr && pending && (
        <Modal title="微信扫码支付" closeLabel="关闭" compact onClose={() => setQr('')}>
          <div className="wechat-code">
            <img width="245" height="245" src={qr} alt="微信支付二维码" />
            <strong>MarkGleam PRO · CNY {price}</strong>
            <p>付款后会自动确认，若二维码过期请重新打开订单。</p>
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
              {pro && <small>{l('早鸟价', 'Early bird', '早期価格')}</small>}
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
              <Payment locale={locale} home={home} />
            ) : (
              <a className="asset-button" href={home}>
                <ArrowLeft size={16} />
                {l('返回编辑器', 'Back to editor', 'エディターに戻る')}
              </a>
            )}
          </article>
        ))}
      </section>
      <section className="pricing-faq">
        <h2>{l('换设备后如何使用？', 'Switching devices?', '別の端末で使うには？')}</h2>
        <p>{pricing.limitations[locale]}</p>
      </section>
    </main>
  )
}

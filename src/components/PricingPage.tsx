import { useEffect, useMemo } from 'react'
import { ArrowLeft, Check, Sun, Moon } from 'lucide-react'
import { PoweredBy } from '../../saas/src/ui/PoweredBy'
import { homePath, pagePath, offer, pricingPath, readReturnPath, saveReturnPath } from '../config/pricing'
import { PRODUCT } from '../config/product'
import policy from '../data/policies.json'
import pricing from '../data/pricing.json'
import { trackEvent } from '../lib/analytics'
import { localize } from '../lib/copy'
import { deferPreviewChange, rememberAppearance, rememberLocale } from '../lib/preferences'
import { useHydrated } from '../lib/useHydrated'
import type { Locale } from '../types'
import { AccountProvider, useAccount } from './AccountProvider'
import { AccountMenu } from './AccountMenu'
import { BrandMark } from './BrandMark'
import { CreatorShowcase } from './CreatorShowcase'
import { LanguageSelect } from './LanguageSelect'
import { Payment } from './Payment'
import { PolicyLinks } from './PolicyLinks'

const refunds = policy.pages.find((page) => page.id === 'refund')!

type PricingProps = {
  locale: Locale
  initialPrice?: number
  initialPaused?: boolean
}

export function PricingPage(props: PricingProps) {
  return (
    <AccountProvider onPreviewChange={deferPreviewChange}>
      <PricingContent {...props} />
    </AccountProvider>
  )
}

function PricingContent({ locale, initialPrice, initialPaused }: PricingProps) {
  const l = useMemo(() => localize(locale), [locale])
  const ready = useHydrated()
  const home = homePath(locale)
  const { access, loading, failed } = useAccount()
  // Worker 提供的是匿名目录价格。建单和权益只使用账号接口返回的快照。
  const amount = loading ? initialPrice : access?.plan?.price
  const paused = loading ? initialPaused : access?.salesPaused
  const notice = access?.site?.notice
  const { currency, price, regular } = offer(amount)
  useEffect(() => {
    document.title = pricing.title[locale]
    document.querySelector('meta[name="description"]')?.setAttribute('content', pricing.description[locale])
    document.querySelector('link[rel="canonical"]')?.setAttribute('href', PRODUCT.origin + pricingPath(locale))
    saveReturnPath(window.location.search)
    trackEvent('pricing_view', { locale })
  }, [locale])
  const onLocaleChange = (next: Locale) => {
    rememberLocale(next)
    window.location.assign(pricingPath(next))
  }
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
    l('本机预设与 JSON 导入导出', 'Local presets and JSON import/export', '端末内プリセット・JSON 入出力'),
    l('支持一键切换无水印或 MarkGleam 署名', 'Free watermark-free export or optional MarkGleam signature', '透かしなし・MarkGleam 署名を無料で切替'),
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
            className="icon-button appearance-toggle"
            disabled={!ready}
            aria-label={l('切换外观', 'Toggle appearance', '外観を切り替え')}
            onClick={() => rememberAppearance(document.documentElement.dataset.appearance === 'dark' ? 'light' : 'dark')}
          >
            <Sun size={17} /><Moon size={17} />
          </button>
          <AccountMenu locale={locale} />
        </div>
      </header>
      <section className="pricing-hero">
        <h1>{pricing.h1[locale]}</h1>
        <p>{pricing.intro[locale]}</p>
        {notice && <p role="status">{locale === 'zh-CN' ? notice.zh : notice.en}</p>}
      </section>
      <section className="pricing-cards">
        {[false, true].map((pro) => (
          <article key={String(pro)} className={'pricing-card' + (pro ? ' is-pro' : '')}>
            <h2>
              {pro
                ? l('PRO 永久版', 'PRO Lifetime', 'PRO 買い切り版')
                : l('免费版', 'Free', '無料版')}
              {pro && amount !== undefined && regular && (
                <small data-discount="">{l('首发早鸟价', 'Launch offer', '発売記念価格')}</small>
              )}
            </h2>
            <div className="pricing-price">
              {pro && amount === undefined ? (
                <strong>
                  {loading || failed ? '—' : l('暂未开放', 'Unavailable', '販売休止中')}
                </strong>
              ) : (
                <>
                  <strong data-current-price={pro ? amount : undefined}>{pro ? price : '0'}</strong>
                  <span>{currency}</span>
                  {pro && regular && <del data-discount="">{regular}</del>}
                </>
              )}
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
                <Payment locale={locale} initialPaused={initialPaused} />
                <small className="merchant-note">
                  {l(
                    '由 Creem 收款。税费和实际支付币种以结账页为准。',
                    'Sold by Creem. Checkout shows applicable tax and the final payment currency.',
                    '販売元は Creem です。税額と決済通貨は購入画面でご確認ください。',
                  )}
                </small>
                <a className="refund-note" href={pagePath(refunds, locale)}>
                  {l(
                    '首次购买享 14 天全额退款保障',
                    '14-day money-back guarantee on your first purchase',
                    '初回購入は 14 日間の全額返金保証付き',
                  )}
                </a>
              </>
            ) : (
              <a className="asset-button" href={ready ? readReturnPath(locale) : home}>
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
        {amount !== undefined && !paused && (
          <details id="static-steps">
            <summary>{l('如何购买 PRO？', 'How do I buy PRO?', 'PRO を購入するには？')}</summary>
            <ol>{pricing.steps[locale].map(step => <li key={step}>{step}</li>)}</ol>
          </details>
        )}
        <details>
          <summary>
            {l('永久版包含哪些功能？', 'What does lifetime access cover?', '買い切り版の対象は？')}
          </summary>
          <p>
            {l(
              '账号可永久使用购买时列明的 PRO 功能与云端预设配额（最多 20 套 / 15 MB）。将来单独提供的其他云端或 AI 服务另计。',
              'Lifetime access covers the PRO features and cloud preset quota (20 presets / 15 MB) listed at purchase. Other future cloud or AI services may be sold separately.',
              '購入時に記載された PRO 機能およびクラウドプリセット枠（20 件 / 15 MB）を無期限に利用できます。将来の別売クラウドや AI サービスは別料金となる場合があります。',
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
              '请用购买账号登录并刷新付款状态。如仍未开通，请将「订单记录」中的订单号发到',
              'Sign in with the purchase account and refresh the payment status. If you still need help, send the order ID from your order history to',
              '購入したアカウントでログインし、支払い状況を更新してください。解決しない場合は注文履歴の注文番号を添えてご連絡ください。',
            )}{' '}
            <a href={'mailto:' + PRODUCT.supportEmail}>{PRODUCT.supportEmail}</a>
          </p>
        </details>
        <details>
          <summary>{l('可以退款吗？', 'Can I get a refund?', '返金はできますか？')}</summary>
          <p>
            {refunds.sections[locale][0][1]}{' '}
            <a href={pagePath(refunds, locale)}>{l('申请方式', 'How to apply', '申請方法')}</a>
          </p>
        </details>
        <PolicyLinks locale={locale} />
        <PoweredBy className="powered-by" />
      </section>
    </main>
  )
}

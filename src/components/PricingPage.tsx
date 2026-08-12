import { Check, Crown, Gift, ShieldCheck, Sparkles, X } from 'lucide-react'
import { useEffect, useState, type CSSProperties } from 'react'
import { PRODUCT } from '../config/product'
import { formatMembershipDate, formatPromotionDuration } from '../lib/account'
import { trackEvent } from '../lib/analytics'
import type { Locale } from '../types'
import { useAccount } from './AccountProvider'
import { BrandMark } from './BrandMark'
import { LanguageSelect } from './LanguageSelect'
import { LoginModal } from './LoginModal'

const copy = {
  'zh-CN': {
    eyebrow: '早期用户专享',
    title: '免费领取 1 年 PRO',
    intro: '解锁无水印导出及当前 PRO 基础权益。无需付款、不绑卡、不会自动续费。',
    annual: 'PRO 年付',
    lifetime: 'PRO 永久版',
    standard: '标准价',
    current: '当前免费领取',
    year: '/ 年',
    once: '一次购买，永久使用本地核心功能',
    claim: '登录并免费领取',
    claimed: '已领取 1 年 PRO',
    closed: '本期免费领取已结束',
    closedBody: '已领取的会员权益不受影响；后续开放计划将在这里更新。',
    claimFailed: '领取失败，请稍后重试。',
    future: '即将开放',
    recommended: '长期使用更划算',
    compare: '权益对比',
    free: '免费版',
    pro: 'PRO',
    faq: '常见问题',
    back: '返回编辑器',
    features: [
      ['Markdown、代码、图表与公式编辑', true, true],
      ['PNG、WebP、SVG 与 PDF 导出', true, true],
      ['本地处理，不上传文档内容', true, true],
      ['无水印导出', false, true],
      ['后续基础 PRO 功能', false, true],
    ] as const,
    faqs: [
      ['领取后多久到期？', '从领取成功时开始计算一年，具体到期日会显示在账号与导出界面。'],
      ['一年后会自动扣费吗？', '不会。这是一次免费会员赠送，不需要银行卡，也不会自动续费。'],
      ['永久版包含哪些权益？', '永久版覆盖本地核心 PRO 功能。未来有持续成本的 AI、云存储或团队服务可能单独计费。'],
      ['文档会上传吗？', '不会。Markdown、图片、字体和导出仍在浏览器本地处理；服务器只保存账号、会员与必要的领取统计。'],
    ],
  },
  en: {
    eyebrow: 'Early-user offer',
    title: 'Claim 1 year of PRO free',
    intro: 'Unlock clean exports and current core PRO benefits. No payment, no card, and no auto-renewal.',
    annual: 'PRO Annual', lifetime: 'PRO Lifetime', standard: 'Standard price', current: 'Free to claim now', year: '/ year', once: 'One payment for permanent access to core local features', claim: 'Sign in and claim free', claimed: 'PRO claimed', closed: 'This complimentary offer has ended', closedBody: 'Existing grants are unaffected. Future availability will be announced here.', claimFailed: 'Claim failed. Please try again.', future: 'Coming soon', recommended: 'Best for long-term use', compare: 'Compare benefits', free: 'Free', pro: 'PRO', faq: 'FAQ', back: 'Back to editor',
    features: [
      ['Markdown, code, diagrams, and formulas', true, true],
      ['PNG, WebP, SVG, and PDF exports', true, true],
      ['Local processing; documents are not uploaded', true, true],
      ['Clean exports', false, true],
      ['Future core PRO features', false, true],
    ] as const,
    faqs: [
      ['When does it expire?', 'Your year starts when the claim succeeds. The exact date is shown in your account and export screens.'],
      ['Will I be charged after one year?', 'No. This is a free membership grant with no card and no automatic renewal.'],
      ['What does lifetime include?', 'Lifetime covers local core PRO features. Future AI, cloud storage, or team services with ongoing costs may be sold separately.'],
      ['Are my documents uploaded?', 'No. Documents, images, fonts, and exports stay in your browser. The server stores only account, membership, and essential claim analytics.'],
    ],
  },
  ja: {
    eyebrow: '早期ユーザー特典', title: 'PRO を無料で受け取る', intro: '透かしなしの書き出しと現在の基本 PRO 特典を利用できます。支払い・カード・自動更新はありません。', annual: 'PRO 年間', lifetime: 'PRO 永久版', standard: '通常価格', current: '現在無料', year: '/ 年', once: '一度の購入でローカルの基本機能を永続利用', claim: 'ログインして無料で受け取る', claimed: 'PRO を受取済み', closed: '今回の無料特典は終了しました', closedBody: '受け取り済みの特典には影響しません。今後の提供予定はこのページでお知らせします。', claimFailed: '受け取りに失敗しました。もう一度お試しください。', future: '近日公開', recommended: '長期利用におすすめ', compare: '特典比較', free: '無料', pro: 'PRO', faq: 'よくある質問', back: 'エディターに戻る',
    features: [
      ['Markdown・コード・図・数式', true, true],
      ['PNG・WebP・SVG・PDF 書き出し', true, true],
      ['文書をアップロードしないローカル処理', true, true],
      ['透かしなしの書き出し', false, true],
      ['今後の基本 PRO 機能', false, true],
    ] as const,
    faqs: [
      ['有効期限はいつですか？', '受け取り成功時から 1 年間です。正確な日付はアカウントと書き出し画面に表示されます。'],
      ['1 年後に自動課金されますか？', 'いいえ。カード不要の無料特典で、自動更新もありません。'],
      ['永久版には何が含まれますか？', 'ローカルの基本 PRO 機能が対象です。AI・クラウド保存・チーム機能は将来別料金になる場合があります。'],
      ['文書はアップロードされますか？', 'いいえ。文書・画像・フォント・書き出しはブラウザ内に留まり、サーバーにはアカウント・会員情報・必要な計測だけを保存します。'],
    ],
  },
} satisfies Record<Locale, Record<string, unknown>>

const pricingConfetti = Array.from({ length: 18 }, (_, index) => index)

export function PricingPage({
  locale,
  onLocaleChange,
}: {
  locale: Locale
  onLocaleChange: (locale: Locale) => void
}) {
  const c = copy[locale] as typeof copy['zh-CN']
  const { user, membership, config, claim, lastClaimedAt, lastClaimSource } = useAccount()
  const [loginOpen, setLoginOpen] = useState(false)
  const [claiming, setClaiming] = useState(false)
  const [claimFailed, setClaimFailed] = useState(false)
  const promotionOpen = config.promotion.enabled
  const duration = formatPromotionDuration(config.promotion.durationDays, locale)
  const offerTitle = locale === 'zh-CN'
    ? `免费领取 ${duration} PRO`
    : locale === 'ja'
      ? `PRO を ${duration}無料で受け取る`
      : `Claim ${duration} of PRO free`
  const claimLabel = locale === 'zh-CN'
    ? `登录并免费领取 ${duration}`
    : locale === 'ja'
      ? `ログインして ${duration}無料で受け取る`
      : `Sign in and claim ${duration} free`
  const claimedLabel = `${c.claimed} · ${duration}`
  const justClaimed = Boolean(lastClaimedAt && lastClaimSource === 'pricing')

  useEffect(() => {
    trackEvent('pricing_view')
  }, [])

  const handleClaim = async () => {
    trackEvent('claim_click', { source: 'pricing' })
    if (!user) return setLoginOpen(true)
    if (!promotionOpen) return
    setClaimFailed(false)
    setClaiming(true)
    try {
      await claim('pricing')
    } catch {
      setClaimFailed(true)
    } finally {
      setClaiming(false)
    }
  }

  return (
    <main className="pricing-page">
      <header className="pricing-nav">
        <a className="brand" href="/"><BrandMark /><strong>{PRODUCT.name}</strong></a>
        <div><LanguageSelect locale={locale} onChange={onLocaleChange} /><a href="/">{c.back}</a></div>
      </header>
      <section className="pricing-hero">
        {justClaimed ? (
          <div className="pricing-confetti" aria-hidden="true">
            {pricingConfetti.map((piece) => (
              <i
                key={piece}
                style={{
                  '--x': `${5 + ((piece * 29) % 90)}%`,
                  '--delay': `${(piece % 6) * 55}ms`,
                  '--rotate': `${piece * 41}deg`,
                } as CSSProperties}
              />
            ))}
          </div>
        ) : null}
        <span><Gift size={16} /> {c.eyebrow}</span>
        <h1>{promotionOpen ? offerTitle : c.closed}</h1>
        <p>{promotionOpen ? c.intro : c.closedBody}</p>
        {membership?.plan === 'pro' && membership.expiresAt ? (
          <strong className={`pricing-claimed ${justClaimed ? 'is-celebrating' : ''}`} role="status"><Check size={18} /> {claimedLabel} · {formatMembershipDate(membership.expiresAt, locale)}</strong>
        ) : null}
        {claimFailed ? <p className="pricing-error" role="alert">{c.claimFailed}</p> : null}
      </section>

      <section className="pricing-cards" aria-label={c.compare}>
        <article className="pricing-card is-current">
          <span className="pricing-card-icon"><Sparkles size={20} /></span>
          <h2>{c.annual}</h2>
          <p className="pricing-standard">{c.standard} {promotionOpen
            ? <del>¥{config.prices.annual.amountCents / 100}{c.year}</del>
            : `¥${config.prices.annual.amountCents / 100}${c.year}`}</p>
          <p className="pricing-price"><strong>{promotionOpen ? '¥0' : `¥${config.prices.annual.amountCents / 100}`}</strong> <span>{promotionOpen ? c.current : c.standard}</span></p>
          <button type="button" disabled={claiming || membership?.plan === 'pro' || !promotionOpen} onClick={handleClaim}>
            {membership?.plan === 'pro' ? c.claimed : promotionOpen ? claimLabel : c.closed}
          </button>
          <small><ShieldCheck size={14} /> {c.intro}</small>
        </article>
        <article className="pricing-card is-lifetime">
          <span className="pricing-recommended">{c.recommended}</span>
          <span className="pricing-card-icon"><Crown size={20} /></span>
          <h2>{c.lifetime}</h2>
          <p className="pricing-price"><strong>¥{config.prices.lifetime.amountCents / 100}</strong></p>
          <p>{c.once}</p>
          <button type="button" className="secondary" disabled>{c.future}</button>
        </article>
      </section>

      <section className="pricing-comparison">
        <h2>{c.compare}</h2>
        <div className="comparison-table" role="table">
          <div role="row"><strong role="columnheader" /><strong role="columnheader">{c.free}</strong><strong role="columnheader">{c.pro}</strong></div>
          {c.features.map(([name, free, pro]) => (
            <div role="row" key={name}><span role="cell">{name}</span><span role="cell">{free ? <Check /> : <X />}</span><span role="cell">{pro ? <Check /> : <X />}</span></div>
          ))}
        </div>
      </section>

      <section className="pricing-faq"><h2>{c.faq}</h2>{c.faqs.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</section>
      {loginOpen && <LoginModal source="pricing" onClose={() => setLoginOpen(false)} />}
    </main>
  )
}

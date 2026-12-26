import { ArrowLeft, Check, Sun, Moon } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { PoweredBy } from '../../saas/src/ui/PoweredBy'
import { homePath, offer } from '../config/pricing'
import pricing from '../data/pricing.json'
import { accountPath } from '../lib/account'
import { trackEvent } from '../lib/analytics'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import type { Locale } from '../types'
import { useAccount } from './AccountProvider'
import { AccountMenu } from './AccountMenu'
import { BrandMark } from './BrandMark'
import { LanguageSelect } from './LanguageSelect'
import { Payment } from './Payment'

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
  const { access } = useAccount()
  const home = homePath(locale)
  const { currency, price, regular } = offer(locale, access)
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
              {pro && regular && <small>{l('早鸟价', 'Early bird', '早期価格')}</small>}
            </h2>
            <div className="pricing-price">
              <strong>{pro ? price : '0'}</strong> {currency}{' '}
              {pro && regular && <del>{regular}</del>}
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
              <Payment locale={locale} />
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
        <p>
          <a href={accountPath(locale, '/privacy')}>
            {l('隐私政策', 'Privacy policy', 'プライバシー')}
          </a>
          {' · '}
          <a href={accountPath(locale, '/terms')}>{l('服务条款', 'Terms', '利用規約')}</a>
        </p>
        <PoweredBy className="powered-by" />
      </section>
    </main>
  )
}

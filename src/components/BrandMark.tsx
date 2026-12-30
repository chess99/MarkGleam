import { ShieldCheck } from 'lucide-react'
import { homePath, PRODUCT } from '../config/product'
import { t } from '../i18n'
import type { Locale } from '../types'

export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <img src="/favicon.svg" alt="" draggable={false} />
    </span>
  )
}

export function EditorBrand({ locale }: { locale: Locale }) {
  return (
    <a className="brand" href={homePath(locale)}>
      <BrandMark />
      <div className="brand-title">
        <span>{PRODUCT.name}</span>
        <span className="sr-only">
          {locale === 'zh-CN'
            ? '结构化内容视觉工作台'
            : locale === 'ja'
              ? '構造化コンテンツのビジュアルワークスペース'
              : 'Structured content visual workspace'}
        </span>
      </div>
      <span className="brand-tagline">
        <ShieldCheck size={14} />
        {t(locale, 'tagline')}
      </span>
    </a>
  )
}

import { Check } from 'lucide-react'
import { offer, pricingUrlWithReturn, isBatchEditor } from '../config/pricing'
import pricing from '../data/pricing.json'
import { t } from '../i18n'
import { localize } from '../lib/copy'
import { getProFeatureLabel, type ProFeatureId } from '../lib/proFeatures'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { Modal } from './Modal'

export function ProDialog({
  onClose,
  preview,
  features,
  returnTo,
  onRestore,
}: {
  onClose: () => void
  preview?: boolean
  features?: ProFeatureId[]
  returnTo?: string
  onRestore?: () => void
}) {
  const locale = useAppStore((s) => s.locale)
  const l = localize(locale)
  const { access } = useAccount()
  const plan = access?.plan
  const paused = access && (access.salesPaused || !plan)
  const { currency, price } = offer(plan?.price)
  const upgradeHref = pricingUrlWithReturn(
    locale,
    returnTo ?? window.location.pathname,
  )
  return (
    <Modal title="MarkGleam PRO" onClose={onClose} closeLabel={t(locale, 'close')} compact>
      <div className="pro-details">
        {preview && (
          <>
            <p>
              {paused ? pricing.salesPaused[locale] : l(
                '当前画布正在预览 PRO 样式。可开通后导出，或暂隐 PRO 效果免费导出（已调好的设置会保留）。',
                'You’re previewing PRO styles. Upgrade once to export them, or hide PRO effects to export free while keeping your draft.',
                'PRO スタイルのプレビュー中です。購入して書き出すか、PRO 効果を隠して無料で書き出せます（編集内容は保持されます）。',
              )}
            </p>
            {features && features.length > 0 && (
              <div className="pro-feature-chips">
                {features.map((id) => (
                  <span key={id}>{getProFeatureLabel(id, locale)}</span>
                ))}
              </div>
            )}
          </>
        )}
        <ul>
          {pricing.schemaFeatures[locale].map((item) => (
            <li key={item}>
              <Check size={15} />
              {item}
            </li>
          ))}
        </ul>
        {!paused && <a
          className="primary-button"
          href={upgradeHref}
          target={isBatchEditor(location.pathname) ? '_blank' : undefined}
          rel="noopener"
        >
          {l('查看永久版', 'Explore lifetime access', '買い切り版を見る')}
          {plan && (
            <>
              {' '}
              · {currency} {price}
            </>
          )}
        </a>}
        {paused && !preview && <p>{pricing.salesPaused[locale]}</p>}
        {preview && (
          <button
            type="button"
            className="asset-button"
            onClick={() => {
              useAppStore.getState().setProPreviewSuppressed(true)
              onRestore?.()
            }}
          >
            {l(
              '暂隐 PRO 效果，免费导出',
              'Export free style (keep PRO draft)',
              'PRO 効果を隠して無料書き出し',
            )}
          </button>
        )}
      </div>
    </Modal>
  )
}

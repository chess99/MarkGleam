import { useAccount } from './AccountProvider'
import { Check } from 'lucide-react'
import { offer, pricingPath } from '../config/pricing'
import pricing from '../data/pricing.json'
import { t } from '../i18n'
import { localize } from '../lib/copy'
import { useAppStore } from '../store'
import { endStylePreview } from '../lib/stylePreview'
import { Modal } from './Modal'

export function ProDialog({
  onClose,
  preview,
  onRestore,
}: {
  onClose: () => void
  preview?: boolean
  onRestore?: () => void
}) {
  const locale = useAppStore((s) => s.locale)
  const l = localize(locale)
  const { access } = useAccount()
  const plan = access?.plan
  const { currency, price } = offer(plan?.price)
  return (
    <Modal title="MarkGleam PRO" onClose={onClose} closeLabel={t(locale, 'close')} compact>
      <div className="pro-details">
        {preview && (
          <p>
            {l(
              '当前画布正在预览 PRO 样式。可开通后导出，或恢复原样式继续免费导出。',
              'You’re previewing a PRO style. Upgrade to export it or return to your original style for free.',
              'PRO スタイルのプレビュー中です。購入して書き出すか、元のスタイルに戻して無料で書き出せます。',
            )}
          </p>
        )}
        <ul>
          {pricing.schemaFeatures[locale].map((item) => (
            <li key={item}>
              <Check size={15} />
              {item}
            </li>
          ))}
        </ul>
        <a className="primary-button" href={pricingPath(locale)}>
          {l('查看永久版', 'Explore lifetime access', '買い切り版を見る')}
          {plan && (
            <>
              {' '}
              · {currency} {price}
            </>
          )}
        </a>
        {preview && (
          <button
            type="button"
            className="asset-button"
            onClick={() => {
              endStylePreview()
              onRestore?.()
            }}
          >
            {l(
              '恢复原样式，继续免费导出',
              'Restore original style for free export',
              '元のスタイルで無料書き出し',
            )}
          </button>
        )}
      </div>
    </Modal>
  )
}

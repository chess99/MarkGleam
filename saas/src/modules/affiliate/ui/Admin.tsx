import { useState } from 'react'
import { ChoiceField } from '../../../components/blocks/editorial-fields'
import { Input } from '../../../components/ui/input'
import { adminStyle as ui } from '../../../components/blocks/admin-controls'
import { PartnerReview, MarkPayout, PayoutExport, CommissionLines } from './PartnerOps'
import { AdminList } from '../../../ui/AdminList'
import type { Withdrawal } from './PartnerOps'
import { useUi, money, Status, stamp, values, Send } from '../../../ui/common'
import type { PanelProps } from '../../../ui/module'

const cents = (text: string) => Math.round(Number(text) * 100)
function Commission() {
  const { state, run, t } = useUi()
  const policy = state.data.affiliate?.policy
  const [mode, set] = useState<string>(policy?.mode ?? 'all')
  if (!policy) return null
  return (
    <form
      className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6"
      onSubmit={(e) => {
        const { rate, freezeDays, firstN, minimum } = values(e)
        void run('affiliate.configure', {
          basisPoints: cents(rate),
          mode,
          firstN: firstN ? +firstN : policy.firstN,
          freezeDays: +freezeDays,
          minimum: cents(minimum),
        })
      }}
    >
      <h2 className="text-xl leading-tight font-semibold tracking-tight">{t('佣金规则', 'Referral policy')}</h2>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
          {t('美元订单返佣比例（%）', 'USD commission (%)')}
          <Input
            name="rate"
            type="number"
            step=".01"
            min="0"
            max="100"
            required
            defaultValue={policy.basisPoints / 100}
          />
        </label>
        <ChoiceField
          label={t('适用订单', 'Eligible orders')}
          value={mode}
          change={set}
          choices={[
            { value: 'all', label: t('全部订单', 'All orders') },
            { value: 'first', label: t('首单', 'First order') },
            { value: 'firstN', label: t('前 N 单', 'First N orders') },
          ]}
        />
        {mode === 'firstN' && (
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            {t('订单数量', 'Order count')}
            <Input name="firstN" type="number" min="1" max="1000" required defaultValue={policy.firstN} />
          </label>
        )}
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
          {t('冻结期（天）', 'Hold (days)')}
          <Input name="freezeDays" type="number" min="0" max="365" required defaultValue={policy.freezeDays} />
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
          {t('最低提现额（美元）', 'Payout minimum (USD)')}
          <Input
            name="minimum"
            type="number"
            min=".01"
            max="100000"
            step=".01"
            required
            defaultValue={policy.minimum / 100}
          />
        </label>
      </div>
      <div>
        <Send operation="affiliate.configure" variant="dark">
          {t('保存规则', 'Save policy')}
        </Send>
      </div>
    </form>
  )
}

export default function PartnerPanel({ initial }: PanelProps) {
  const { t } = useUi()
  return (
    <>
      <PartnerReview />
      <Commission />
      <CommissionLines />
      <PayoutExport />
      <h2 className="text-[17px] font-bold tracking-tight">{t('提现申请', 'Payout requests')}</h2>
      <AdminList<Withdrawal>
        operation="affiliate.withdrawals"
        initial={initial}
        labels={['pending', 'paid', 'rejected']}
        placeholder={t('搜索收款账户或邮箱', 'Search payout account or email')}
        render={(page) => (
          <div className={ui.list}>
            {page.map((w) => (
              <div className={ui.row} key={w.id}>
                <div>
                  {money(w.amount)} · {w.account} <Status value={w.status} />
                  <small className={ui.note}>
                    {w.email ?? w.userId} · {stamp(w.createdAt)}
                  </small>
                </div>
                {w.status === 'pending' ? (
                  <MarkPayout payout={w} />
                ) : (
                  w.transferReference && <code>{w.transferReference}</code>
                )}
              </div>
            ))}
          </div>
        )}
      />
    </>
  )
}

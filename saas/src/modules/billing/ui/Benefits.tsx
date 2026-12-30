import { Gift, Coins } from 'lucide-react'
import { useConfirmation } from '../../../components/ui/confirmation'
import { adminStyle as ui, AdminButton } from '../../../components/blocks/admin-controls'
import { Input } from '../../../components/ui/input'
import { product } from '../../../product'
import { MemberFields, membershipPlans } from './AdminCommerce'
import { Send, useUi, values } from '../../../ui/common'
import type { UserToolProps } from '../../../ui/module'

export function UserActions({ select, target }: UserToolProps) {
  const { t, state } = useUi()
  return (
    <>
      {!product.lifetime && (
        <AdminButton variant="secondary" onClick={() => select('credits')}>
          <Coins />
          {t('发放积分', 'Grant credits')}
        </AdminButton>
      )}
      {target.accessLevel !== 'lifetime' && membershipPlans(state.data.plans).length > 0 && <AdminButton onClick={() => select('member')}>
        <Gift />
        {t('赠送会员', 'Gift membership')}
      </AdminButton>}
    </>
  )
}

export function UserTools({ target, tab, select }: UserToolProps) {
  const ask = useConfirmation()
  const { t, run, notify } = useUi()
  function done() {
    notify(t('权益已发放', 'Benefits granted'))
    select('history')
  }
  return tab === 'credits' ? (
    <div className={ui.stack}>
      <form
        className={ui.stack}
        onSubmit={(e) => {
          const { amount, days, reason } = values(e)
          void run(
            'credits.grant',
            { userId: target.id, amount: +amount, days: days ? +days : undefined, reason: reason || undefined },
            done,
          )
        }}
      >
        <label className={ui.label}>
          {t('积分', 'Credits')}
          <Input name="amount" type="number" min="1" max="1000000" required />
        </label>
        <label className={ui.label}>
          {t('有效期（天）', 'Valid for (days)')}
          <Input name="days" type="number" min="1" max="3650" />
        </label>
        <label className={ui.label}>
          {t('原因', 'Reason')}
          <Input name="reason" maxLength={200} />
        </label>
        <Send operation="credits.grant">{t('确认发放', 'Confirm grant')}</Send>
      </form>
      <details className="rounded-control border border-border p-3">
        <summary className="cursor-pointer text-sm font-semibold">
          {t('扣除可用积分', 'Deduct available credits')}
        </summary>
        <form
          className={ui.stack + ' pt-3'}
          onSubmit={(e) => {
            const { deduction, reason } = values(e)
            void run('credits.deduct', { userId: target.id, amount: +deduction, reason }, done)
          }}
        >
          <p className={ui.note}>
            {t(
              '只扣可用余额，不影响在途预占，不产生负余额。',
              'Uses available credits only. Pending reservations and other grants are not canceled.',
            )}
          </p>
          <label className={ui.label}>
            {t('扣除积分', 'Credits to deduct')}
            <Input name="deduction" type="number" min="1" max="1000000" required />
          </label>
          <label className={ui.label}>
            {t('扣除原因', 'Reason for deduction')}
            <Input name="reason" maxLength={200} required />
          </label>
          <Send operation="credits.deduct">{t('确认扣除', 'Confirm deduction')}</Send>
        </form>
      </details>
    </div>
  ) : tab === 'member' ? (
    <form
      className={ui.stack}
      onSubmit={async (e) => {
        const { planId, duration, memberDays } = values(e)
        const lifetime = duration === 'lifetime'
        const prompt = lifetime
          ? t(`确认向 ${target.email} 赠送永久会员？`, `Grant lifetime access to ${target.email}?`)
          : product.lifetime
            ? t(`确认向 ${target.email} 赠送 ${memberDays} 天会员？`, `Grant ${memberDays} days of access to ${target.email}?`)
            : t('确认赠送会员并发放完整套餐积分？', 'Grant this membership and its full credit allowance?')
        if (await ask(prompt))
          void run('billing.gift', { userId: target.id, planId, ...(lifetime ? { lifetime: true } : { memberDays: +memberDays }) }, done)
      }}
    >
      <MemberFields gift />
      <Send operation="billing.gift">{t('确认赠送', 'Confirm gift')}</Send>
    </form>
  ) : null
}

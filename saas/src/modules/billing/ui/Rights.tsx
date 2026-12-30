import { product } from '../../../product'
import { ChoiceField } from '../../../components/blocks/editorial-fields'
import { useConfirmation } from '../../../components/ui/confirmation'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'
import { useId, useState } from 'react'
import { AdminList } from '../../../ui/AdminList'
import { Send, stamp, useUi, values } from '../../../ui/common'

type Event = {
  id: string
  kind: string
  phase?: string
  label: string
  createdAt: number
  amount?: number
  endsAt?: number
  memberDays?: number
}
const labels: Record<string, [string, string]> = {
  grant: ['积分入账', 'Credit grant'],
  expire: ['积分到期', 'Credit expiry'],
  refund: ['退款收回积分', 'Refund adjustment'],
  revoke: ['试用积分收回', 'Trial credit reversal'],
  gift: ['赠送会员', 'Gift membership'],
  code: ['兑换会员', 'Redeemed membership'],
  paid: ['订阅入账', 'Subscription paid'],
  refunded: ['订阅退款', 'Subscription refunded'],
  invite: ['试用邀请', 'Trial invitation'],
  trial: ['开始试用', 'Trial accepted'],
  revoked: ['试用已撤销', 'Trial revoked'],
}
export function Rights({ userId }: { userId?: string }) {
  const ask = useConfirmation()
  const { t, run, state, busy } = useUi('trial.accept', 'trial.revoke')
  const [inviting, set] = useState(false)
  const formId = useId()
  const plans = (state.data.admin?.plans ?? state.data.plans ?? []).filter(
    (p) => p.enabled !== false && (p.interval !== 'once' || p.id===product.lifetime?.id),
  )
  return (
    <section
      className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6"
      aria-label={t('权益记录', 'Benefit history')}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl leading-tight font-semibold tracking-tight">{t('权益记录', 'Benefit history')}</h2>
        {userId && plans.length > 0 && (
          <Button
            variant="outline"
            aria-expanded={inviting}
            aria-controls={inviting ? formId : undefined}
            onClick={() => set(!inviting)}
          >
            {t('邀请试用', 'Invite to trial')}
          </Button>
        )}
      </div>
      {inviting && userId && (
        <form
          id={formId}
          className="grid min-w-0 gap-4"
          onSubmit={(e) => {
            const { planId, days } = values(e)
            void run('trial.invite', { userId, planId, memberDays: +days }, () => set(false))
          }}
        >
          <ChoiceField label={t('试用套餐', 'Trial plan')} name="planId" required placeholder={t('选择套餐','Choose a plan')} choices={plans.map(p=>({value:p.id,label:p.name+' · '+p.id+(p.credits?' · '+p.credits+' '+t('积分','credits'):'')}))} />
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            {t('试用天数', 'Trial days')}
            <Input type="number" name="days" required min="1" max="30" defaultValue="7" />
          </label>
          <small className="block text-sm leading-relaxed text-muted-foreground">
            {t(
              '仅此账户可在七天内领取。有有效会员或订阅时不能叠加；试用不续费。',
              'Only this account can accept within seven days. Active memberships or subscriptions cannot be stacked. No renewal.',
            )}
          </small>
          <Send operation="trial.invite">{t('发送站内邀请', 'Send in-app invitation')}</Send>
        </form>
      )}
      <AdminList<Event>
        operation={userId ? 'billing.rights' : 'my.rights'}
        userId={userId}
        pageSize={6}
        empty={!userId && <p className="text-sm text-muted-foreground">
          {t('还没有权益变动。购买、试用和赠送记录会显示在这里。','Purchases, trials and gifts will appear here.')}
        </p>}
        placeholder={userId ? t('搜索权益或记录编号', 'Search benefits or record ID') : undefined}
        render={(items) => (
          <div className="min-w-0 divide-y divide-border">
            {items.map((v) => {
              const canAct =
                ((v.kind === 'invite' && v.phase === 'invited') || (v.kind === 'trial' && v.phase === 'active')) &&
                v.endsAt! > Date.now()
              const name: [string,string] = product.lifetime && v.kind==='paid' ? ['买断付款','Lifetime purchase']
                : v.kind==='gift' && v.endsAt === undefined ? ['赠送永久会员','Lifetime gift']
                : product.lifetime && v.kind==='refunded' ? ['买断退款','Lifetime refund'] : labels[v.kind]
              return (
                <div
                  className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3"
                  key={v.kind + v.id}
                >
                  <div>
                    <b>{name ? t(...name) : v.kind}</b> · {v.label}
                    {v.kind === 'invite' && v.memberDays && (
                      <small className="block text-sm leading-relaxed text-muted-foreground">
                        {v.memberDays} {t('天试用，不自动续费', 'trial days, no automatic renewal')}
                      </small>
                    )}
                    <small className="block text-sm leading-relaxed text-muted-foreground">
                      {stamp(v.createdAt)}
                        {v.endsAt ? <> · {v.kind === 'invite' ? t('领取截止', 'Claim by') : t('截至', 'Until')} {stamp(v.endsAt)}</> : null}
                    </small>
                    {!product.lifetime && v.amount !== undefined && (
                      <small className="block text-sm leading-relaxed text-muted-foreground">
                        {v.amount} {t('积分', 'credits')}
                      </small>
                    )}
                  </div>
                  {canAct &&
                    (userId ? (
                      <Button
                        variant="outline"
                        disabled={busy}
                        className="text-destructive"
                        onClick={async () => {
                          if (
                            (await ask(
                              product.lifetime ? t('撤销这个邀请或试用？其他会员权益不受影响。', 'End this invitation or trial? Other benefits will be kept.') : t(
                                '撤销这个邀请或试用？仅收回本次剩余可用积分，已花积分和其他权益不变。',
                                'End this invitation or trial? Only its unused available credits are removed. Spent credits and other benefits are unchanged.',
                              ),
                            ))
                          )
                            void run('trial.revoke', { id: v.id, userId })
                        }}
                      >
                        {t('撤销', 'Revoke')}
                      </Button>
                    ) : (
                      v.kind === 'invite' && (
                        <Button disabled={busy} onClick={() => void run('trial.accept', { id: v.id })}>
                          {t('领取试用', 'Accept trial')}
                        </Button>
                      )
                    ))}
                </div>
              )
            })}
          </div>
        )}
      />
    </section>
  )
}

import type { ReactNode } from 'react'
import { PromoBuyer } from './PromoBuyer'
import { product } from '../../../product'
import { Check, Coins } from 'lucide-react'
import { ClientControls } from '../../../components/blocks/client-controls'
import { Button } from '../../../components/ui/button'
import { Alert } from '../../../components/ui/feedback'
import { paperStyle } from '../../../components/blocks/document-page'
import { paymentOptions } from './orders'
import type { Plan } from '../domain/model'
import { Empty, money, useUi } from '../../../ui/common'

export function expected(plan: Plan) {
  return { expectedPrice: plan.price, expectedCredits: plan.credits, expectedCnyPrice: plan.cnyPrice ?? 0 }
}

export function PlanOptions({ benefits }: { benefits?: (plan: Plan) => ReactNode }) {
  const {
    state: { data, user, providers, sandbox },
    t,
    run,
    pay,
    login,
    busy,
  } = useUi('billing.checkout')
  if (providers.salesPaused) return <Alert>
    {t('暂不接受新订单，已有订单和会员权益不受影响。', 'New orders are paused. Existing orders and benefits are unaffected.')}
  </Alert>
  const lifetime = product.lifetime
  const owned = !!lifetime && data.lifetimeOrder?.status === 'paid'
  const plans = (data.plans ?? []).filter(plan => !lifetime || plan.id === lifetime.id).map(plan => ({ plan, ...paymentOptions(providers, sandbox, plan) }))
  const enabled = plans.some(item => item.price)
  return (
    <ClientControls className="grid min-w-0 gap-6">
      <noscript><p>{t('请启用 JavaScript 后下单。','Enable JavaScript to place an order.')}</p></noscript>
      {!enabled && !owned && <Alert>{t('在线支付尚未开放。', 'Payments are currently unavailable.')}</Alert>}
      {!plans.length && <Empty>{t('暂无可用套餐', 'No plans are currently available')}</Empty>}
      <div className={lifetime ? 'mx-auto w-full max-w-md' : 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] gap-5'}>
        {plans.map(({ plan: p, price, channels }) => (
          <section
            key={p.id}
            aria-labelledby={'plan-' + p.id}
            className={
              paperStyle +
              ' flex flex-col items-start gap-6 sm:p-8 ' +
              (p.interval === 'month' ? 'border-primary shadow-paper' : '')
            }
          >
            <h2 id={'plan-' + p.id} className="text-2xl font-bold tracking-tight">
              {p.name}
            </h2>
            {price ? <div className="flex flex-wrap items-baseline gap-x-2">
              <strong className="text-[2.6rem] font-bold leading-none tracking-tight tabular-nums">
                {price}
              </strong>
              {lifetime?.regular && lifetime.regular > p.price && (sandbox || channels.some(channel => !['wechat', 'alipay'].includes(channel))) ?
                <s className="text-sm text-muted-foreground">{money(lifetime.regular)}</s> : null}
              <span className="text-sm text-muted-foreground">
                {lifetime ? t('一次付费', 'one-time payment') : p.interval === 'once'
                  ? t('一次性', 'once')
                  : p.interval === 'month'
                    ? t('/ 月', '/ month')
                    : t('/ 年', '/ year')}
              </span>
            </div> : <p className="text-muted-foreground">{t('暂未开放', 'Currently unavailable')}</p>}
            <ul className="grid w-full gap-3 border-t border-border pt-5 text-base [&_li]:flex [&_li]:items-start [&_li]:gap-2 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-accent-foreground">
              {lifetime ? <li><Check aria-hidden="true" />{t('永久使用，无需续费', 'Lifetime access, no renewal')}</li> : <>
              <li>
                <Coins aria-hidden="true" />
                {p.credits} {t('积分', 'credits')}
              </li>
              <li>
                <Check aria-hidden="true" />
                {p.interval === 'once'
                    ? t('长期有效', 'No expiration')
                    : providers.stripeAuto || providers.creemAutoPlans?.includes(p.id)
                      ? t('可选自动续费', 'Automatic renewal available')
                      : t('到期手动续订', 'Renew manually')}
              </li>
              </>}
              {benefits?.(p)}
            </ul>
            <Button
              className="mt-auto min-h-12 w-full text-base"
              variant={lifetime || p.interval === 'month' ? 'default' : 'outline'}
              disabled={busy || !price || owned}
              onClick={() =>
                user
                  ? run('billing.checkout', { planId: p.id, ...expected(p) }, (r) => pay(r.orderId!, r.order))
                  : login()
              }
            >
              {owned ? t('已开通永久版', 'Lifetime access active') : lifetime ? t('购买永久版', 'Get lifetime access') : p.interval === 'once'
                ? t('购买积分', 'Buy credits')
                : p.interval === 'month'
                  ? t('按月订阅', 'Subscribe monthly')
                  : t('按年订阅', 'Subscribe yearly')}
            </Button>
            {!lifetime && user && paymentOptions(providers, sandbox, p, true).price && <PromoBuyer plan={p} />}
          </section>
        ))}
      </div>
    </ClientControls>
  )
}

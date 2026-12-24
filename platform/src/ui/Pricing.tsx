import { PromoBuyer } from './PromoBuyer'
import { enabled as feature } from '../product'
import { Check, Coins } from 'lucide-react'
import { Button } from '../components/ui/button'
import { Alert } from '../components/ui/feedback'
import { paperStyle } from '../components/blocks/document-page'
import { Empty, Layout, paymentOptions, useUi, type Plan } from './common'

export function expected(plan: Plan) {
  return { expectedPrice: plan.price, expectedCredits: plan.credits, expectedCnyPrice: plan.cnyPrice ?? 0 }
}

export function Pricing() {
  const {
    state: { data, user, providers, sandbox },
    t,
    run,
    pay,
    login,
    busy,
  } = useUi()
  const plans = data.plans.map(plan => ({ plan, ...paymentOptions(providers, sandbox, plan) }))
  const enabled = plans.some(item => item.price)
  return (
    <Layout title={t('定价', 'Pricing')}>
      <div className="grid min-w-0 gap-6">
        {(data.signupCredits > 0 || feature('ai')) && (
          <p className="max-w-prose text-base leading-relaxed text-muted-foreground">
            {data.signupCredits > 0 &&
              t(
                `新账户获赠 ${data.signupCredits} 积分，有效期 ${data.signupDays} 天。`,
                `New accounts get ${data.signupCredits} credits for ${data.signupDays} days. `,
              )}
            {feature('ai') &&
              t(`每张海报消耗 ${data.costs.image} 积分。`, `Each poster costs ${data.costs.image} credits.`)}
          </p>
        )}
        {sandbox && (
          <Alert>{t('沙盒环境：模拟支付，无实际扣款。', 'Payments are simulated in this sandbox.')}</Alert>
        )}
        {!enabled && <Alert>{t('在线支付尚未开放。', 'Payments are currently unavailable.')}</Alert>}
        {!data.plans.length && <Empty>{t('暂无可用套餐', 'No plans are currently available')}</Empty>}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-4">
          {plans.map(({ plan: p, price }) => (
            <section
              key={p.id}
              aria-labelledby={'plan-' + p.id}
              className={
                paperStyle +
                ' flex flex-col items-start gap-5 ' +
                (p.interval === 'month' ? 'border-primary shadow-paper' : '')
              }
            >
              <h2 id={'plan-' + p.id} className="text-xl font-semibold tracking-tight">
                {p.name}
              </h2>
              {price ? <div className="flex flex-wrap items-baseline gap-x-2">
                <strong className="text-3xl font-bold tracking-tight tabular-nums">
                  {price}
                </strong>
                <span className="text-sm text-muted-foreground">
                  {p.interval === 'once'
                    ? t('一次性', 'once')
                    : p.interval === 'month'
                      ? t('/ 月', '/ month')
                      : t('/ 年', '/ year')}
                </span>
              </div> : <p className="text-muted-foreground">{t('暂未开放', 'Currently unavailable')}</p>}
              <ul className="grid w-full gap-2 border-t border-border pt-4 text-sm [&_li]:flex [&_li]:items-start [&_li]:gap-2 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-accent-foreground">
                <li>
                  <Coins aria-hidden="true" />
                  {p.credits} {t('积分', 'credits')}
                </li>
                <li>
                  <Check aria-hidden="true" />
                  {feature('ai')
                    ? t(
                        '可生成 ' + Math.floor(p.credits / data.costs.image) + ' 张海报',
                        'Up to ' + Math.floor(p.credits / data.costs.image) + ' posters',
                      )
                    : p.interval === 'once'
                      ? t('长期有效', 'No expiration')
                      : providers.stripeAuto || providers.creemAutoPlans?.includes(p.id)
                        ? t('可选自动续费', 'Automatic renewal available')
                        : t('到期手动续订', 'Renew manually')}
                </li>
              </ul>
              <Button
                className="mt-auto w-full"
                variant={p.interval === 'month' ? 'default' : 'outline'}
                disabled={busy || !price}
                onClick={() =>
                  user
                    ? run('billing.checkout', { planId: p.id, ...expected(p) }, (r) => pay(r.orderId!, r.order))
                    : login()
                }
              >
                {p.interval === 'once'
                  ? t('购买积分', 'Buy credits')
                  : p.interval === 'month'
                    ? t('按月订阅', 'Subscribe monthly')
                    : t('按年订阅', 'Subscribe yearly')}
              </Button>
              {user && paymentOptions(providers, sandbox, p, true).price && <PromoBuyer plan={p} />}
            </section>
          ))}
        </div>
        {feature('ai') && (
          <p className="text-sm text-muted-foreground">
            {t('积分可用于海报、文案、音乐和视频。', 'Credits cover posters, writing, music and video.')}
          </p>
        )}
      </div>
    </Layout>
  )
}

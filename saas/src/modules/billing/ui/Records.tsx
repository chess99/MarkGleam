import { product } from '../../../product'
import { useEffect, useState } from 'react'
import { useConfirmation } from '../../../components/ui/confirmation'
import { adminStyle as ui, AdminButton, AdminDialog } from '../../../components/blocks/admin-controls'
import { PaymentRefund } from './StripeRefund'
import { AdminRecords, RecordIdentity } from '../../../components/blocks/admin-records'
import type { OrderSummary } from './orders'
import { siteFetch, stamp, money, useUi } from '../../../ui/common'

type Activity = 'billing.orders' | 'billing.payments' | 'billing.refunds'

export function Records({ operation, userId }: { operation: Activity; userId?: string }) {
  const { t } = useUi()
  const labels = operation === 'billing.orders'
    ? ['pending', 'paid', 'refunded']
    : operation === 'billing.payments'
      ? ['paid', 'refunded']
      : undefined
  return (
    <AdminRecords<OrderSummary>
      operation={operation}
      userId={userId}
      labels={labels}
      placeholder={t('搜索订单号、商品编号或支付渠道', 'Search order ID, plan ID or provider')}
      itemLabel={t('订单', 'Order')}
      valueLabel={t('金额', 'Amount')}
      summary={(order) => ({
        name: order.planId,
        provider: order.paymentProvider,
        value: money(order.amount, order.currency),
        at: operation === 'billing.refunds' ? order.refundedAt : operation === 'billing.payments' ? order.paidAt : undefined,
      })}
      renderDetail={(order, close, person) => (
        <RecordDetail key={order.id} initial={order} refreshable={operation === 'billing.orders'} userId={person} close={close} />
      )}
    />
  )
}

export function useLocalOrder(id: string, userId: string | undefined, refreshable = true) {
  const [attempt, retry] = useState(0)
  const [result, set] = useState<{ order: OrderSummary; at: number } | 'unavailable' | 'error'>()
  useEffect(() => {
    if (!refreshable) return
    const controller = new AbortController()
    async function refresh() {
      try {
        const response = await siteFetch('/api/actions/billing.orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: id, userId, limit: 1 }),
          signal: controller.signal,
        })
        if ([401, 403, 404].includes(response.status)) {
          if (!controller.signal.aborted) set('unavailable')
          return
        }
        if (!response.ok) throw Error()
        const { items }: { items: OrderSummary[] } = await response.json()
        const order = items[0]
        if (!controller.signal.aborted) {
          set(
            order && order.id === id && (!userId || order.userId === userId)
              ? { order, at: Date.now() }
              : 'unavailable',
          )
        }
      } catch {
        if (!controller.signal.aborted) set('error')
      }
    }
    void refresh()
    return () => controller.abort()
  }, [id, userId, refreshable, attempt])

  return {
    result,
    refresh: () => {
      set(undefined)
      retry((n) => n + 1)
    },
  }
}

function RecordDetail({
  initial,
  refreshable,
  userId,
  close,
}: {
  initial: OrderSummary
  refreshable: boolean
  userId?: string
  close: () => void
}) {
  const ask = useConfirmation()
  const {
    t,
    run,
    state: { admin, sandbox },
  } = useUi()
  const id = initial.id
  const { result, refresh } = useLocalOrder(id, userId, refreshable)
  const current = typeof result === 'object' ? result : undefined
  const detail = refreshable ? current?.order : initial
  return (
    <AdminDialog title={t('订单详情', 'Order details')} close={close}
      className={refreshable ? 'h-[min(90dvh,38rem)] content-start' : undefined}>
      {refreshable && (
        <>
          <p className="leading-relaxed text-muted-foreground">
            {t(
              '仅查看本站记录。刷新不访问支付服务商，也不确认渠道的收款或退款结果。',
              "This is the site's local record. Refresh does not contact the payment provider or confirm payment or refund there.",
            )}
          </p>
          <div className="grid justify-items-start gap-2">
            <span role="status" className="min-h-[3em]">
              {current ? (
                <>
                  {t('本地记录读取时间', 'Local record checked')}: {stamp(current.at)}
                </>
              ) : result === 'unavailable' ? (
                t('订单不存在或无权查看。', 'This order is unavailable.')
              ) : result === 'error' ? (
                t('本地记录读取失败，请重试。', 'Could not read the local record. Try again.')
              ) : (
                t('正在读取本地记录…', 'Reading the local record…')
              )}
            </span>
            <AdminButton disabled={!result} onClick={refresh}>
              {t('刷新本地记录', 'Refresh local record')}
            </AdminButton>
          </div>
        </>
      )}
      {detail && (
        <>
          <RecordIdentity row={detail} statusPrefix={refreshable && <>{t('本地状态', 'Local status')}: </>} />
          <div className={ui.row}>
            {detail.planId}
            <b>{money(detail.amount, detail.currency)}</b>
          </div>
          {admin && !product.lifetime && detail.credits !== undefined && (
            <div className={ui.row}>
              {detail.planName ?? detail.planId}
              <span>
                {detail.credits} {t('积分', 'credits')}
              </span>
            </div>
          )}
          {detail.paymentProvider && (
            <div className={ui.row}>
              {t('支付渠道', 'Provider')}
              <b>{detail.paymentProvider}</b>
            </div>
          )}
          {refreshable && !sandbox && (
            <p className="leading-relaxed text-muted-foreground">{providerCheck(detail.paymentProvider, t)}</p>
          )}
          {detail.paidAt && (
            <div className={ui.row}>
              {refreshable ? t('本地入账时间', 'Recorded payment time') : t('支付时间', 'Paid')}
              <span>{stamp(detail.paidAt)}</span>
            </div>
          )}
          {detail.refundedAt && (
            <div className={ui.row}>
              {refreshable ? t('本地退款时间', 'Recorded refund time') : t('退款时间', 'Refunded')}
              <span>{stamp(detail.refundedAt)}</span>
            </div>
          )}
          {refreshable &&
            admin &&
            !sandbox &&
            ['stripe', 'creem', 'paypal', 'wechat', 'alipay'].includes(detail.paymentProvider ?? '') &&
            detail.status !== 'pending' && <PaymentRefund key={detail.id} order={detail} refresh={refresh} />}
          {admin && sandbox && detail.status === 'paid' && (
            <AdminButton
              onClick={async () =>
                (await ask(t('确认全额退款？', 'Refund entire order?'))) &&
                run('billing.refund', { orderId: detail.id }, close)
              }
            >
              {t('退款', 'Refund')}
            </AdminButton>
          )}
        </>
      )}
    </AdminDialog>
  )
}

function providerCheck(provider: string | undefined, t: (zh: string, en: string) => string) {
  const dashboard = {
    stripe: ['Stripe 后台', 'the Stripe Dashboard'],
    creem: ['Creem 后台', 'the Creem Dashboard'],
    paypal: ['PayPal 商户后台', 'the PayPal merchant dashboard'],
    alipay: ['支付宝商家平台', 'the Alipay merchant platform'],
    wechat: ['微信支付商户平台', 'the WeChat Pay merchant platform'],
  }
  const channel =
    provider && Object.hasOwn(dashboard, provider) ? dashboard[provider as keyof typeof dashboard] : undefined
  return channel
    ? t(
        '要确认实际收款或退款，请到 ' + channel[0] + ' 核对原交易、金额和币种。',
        'To confirm a payment or refund, check the original transaction, amount and currency in ' + channel[1] + '.',
      )
    : t(
        '本站未记录可识别的支付渠道。如果是真实付款，请从原支付凭证确认渠道，再在商户后台核对。',
        'The local record has no recognized payment provider. For a real payment, identify the provider from the original receipt and check its merchant dashboard.',
      )
}

import { siteFetch } from '../../../ui/common'
import { ChoiceField } from '../../../components/blocks/editorial-fields'
import { useConfirmation } from '../../../components/ui/confirmation'
import { Alert } from '../../../components/ui/feedback'
import { Button } from '../../../components/ui/button'
import { useEffect, useState } from 'react'
import type { RefundReply } from '../domain/model'
import type { OrderSummary } from './orders'
import { money, stamp, useUi } from '../../../ui/common'

type Receipt = {
  orderId: string
  local: string
  state: keyof ReturnType<typeof labels>
  reply?: RefundReply
  retryable?: boolean
  period?: 'keep' | 'withdraw'
  currency: 'USD' | 'CNY'
  amount: number
  effectsAvailable: boolean
  checkedAt?: number
  submittedAt?: number
  charge?: string
  refundId?: string
  recurring: boolean
  effects?: {
    period: 'none' | 'keep' | 'withdraw'
    credits: number
    commission: number
    frozenCommission?: boolean
    futureOffset?: number
    rejectedWithdrawals: number
    showcase: boolean
  }
}
const labels = (name: string) => ({
  unverified: [`尚未向 ${name} 核对`, `Not checked with ${name}`],
  none: ['本次核对未见退款', 'No refund found for this check'],
  unknown: ['已保留请求，渠道结果未知', 'Request recorded, outcome unknown'],
  pending: ['渠道处理中', `Pending at ${name}`],
  partial: ['已部分退款', 'Partially refunded'],
  failed: ['渠道退款失败或已撤销', 'Refund failed or canceled'],
  review: ['渠道记录需要人工核对', 'Merchant review required'],
  succeeded: ['渠道已全额退款', `Full refund confirmed by ${name}`],
} as const)
const replyLabels = {
  insufficient_balance: ['Creem 可用余额不足，退款请求被拒绝', 'Creem rejected the refund due to insufficient available balance'],
  access_denied: ['Creem 拒绝访问，请检查 API 密钥和退款权限', 'Creem denied access. Check the API key and refund permissions.'],
  not_found: ['Creem 未找到这笔交易，请核对商户和环境', 'Creem could not find the transaction. Check the store and environment.'],
  rejected: ['Creem 拒绝了本次退款请求', 'Creem rejected this refund request'],
  requires_action: ['请到 Creem 后台继续处理退款', 'Action required in the Creem Dashboard'],
  confirming: ['Creem 已返回成功，等待原交易确认全额退款', 'Creem reported success. Waiting for confirmation on the original transaction.'],
  canceled: ['Creem 已取消退款', 'Creem canceled the refund'],
} satisfies Record<NonNullable<RefundReply['reason']>, [string, string]>
async function request(provider: string, orderId: string, action: string, period?: string, signal?: AbortSignal) {
  const res = await siteFetch('/api/payments/' + provider + '/refund', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId, action, period }),
    signal,
  })
  const body = await res.json()
  if (!res.ok || body.orderId !== orderId || !Object.hasOwn(labels(provider), body.state)) throw Error(body.error || provider)
  return body as Receipt
}
export function PaymentRefund({ order, refresh }: { order: OrderSummary; refresh: () => void }) {
  const ask = useConfirmation()
  const { t } = useUi()
  const provider = order.paymentProvider ?? 'stripe'
  const providers: Record<string, string> = {
    stripe: 'Stripe', paypal: 'PayPal', creem: 'Creem', wechat: t('微信支付', 'WeChat Pay'), alipay: t('支付宝', 'Alipay'),
  }
  const name = providers[provider] ?? provider
  const names = labels(name)
  const [receipt, set] = useState<Receipt>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const [period, choose] = useState('keep')
  useEffect(() => {
    const controller = new AbortController()
    request(provider, order.id, 'record', undefined, controller.signal)
      .then((r) => {
        if (!controller.signal.aborted) set(r)
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message)
      })
    return () => controller.abort()
  }, [order.id, provider])
  const retry = receipt?.state === 'unknown' && receipt.retryable && receipt.local === 'paid' && receipt.effectsAvailable
  async function act(action: 'check' | 'submit') {
    if (
      action === 'submit' &&
      !(await ask(
        t('原路全额退回 ', 'Refund the entire original payment of ') +
          money(receipt?.amount ?? order.amount, order.currency) +
          t('？此操作不可撤销。', '? This cannot be undone.'),
      ))
    )
      return
    wait(true)
    fail('')
    try {
      const r = await request(provider, order.id, action, action === 'submit' ? (retry ? receipt.period : period) : undefined)
      set(r)
      if (r.local !== order.status) refresh()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const effects = receipt?.effects
  const reply = provider === 'creem' ? receipt?.reply : undefined
  const statusLabel = reply?.reason ? replyLabels[reply.reason] : receipt && names[receipt.state]
  return (
    <section
      className="grid min-w-0 gap-4 border-t border-border pt-5"
      aria-label={t(`${name} 全额退款`, `${name} full refund`)}
    >
      <h3 className="text-base font-semibold">{t(`${name} 全额退款`, `${name} full refund`)}</h3>
      {receipt && statusLabel && (
        <Alert
          tone={
            receipt.state === 'succeeded'
              ? 'success'
              : ['unknown', 'partial', 'failed', 'review'].includes(receipt.state)
                ? 'danger'
                : 'neutral'
          }
          role="status"
        >
          <b>{t(statusLabel[0], statusLabel[1])}</b>
          {reply && reply.httpStatus >= 400 && (
            <small className="mt-1 block break-all text-xs">
              HTTP {reply.httpStatus}
              {reply.traceId && <> · {t('追踪号', 'Trace ID')} <code>{reply.traceId}</code></>}
            </small>
          )}
          {reply && receipt.submittedAt && (
            <small className="mt-1 block text-xs text-muted-foreground">{t('提交时间', 'Submitted')} {stamp(receipt.submittedAt)}</small>
          )}
          {receipt.checkedAt && (
            <small className="mt-1 block text-xs text-muted-foreground">{t('上次核对', 'Last checked')} {stamp(receipt.checkedAt)}</small>
          )}
        </Alert>
      )}
      {receipt?.charge && (
        <small className="block text-sm leading-relaxed text-muted-foreground">
          {t('渠道交易', 'Charge')}:{' '}
          <code className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{receipt.charge}</code>
        </small>
      )}
      {receipt?.refundId && (
        <small className="block text-sm leading-relaxed text-muted-foreground">
          {t('退款编号', 'Refund ID')}:{' '}
          <code className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{receipt.refundId}</code>
        </small>
      )}
      {error && (
        <Alert tone="danger">
          {error} ·{' '}
          {t(
            '读取失败不能证明没有退款。请重新核对。',
            'A failed check does not mean no refund was issued. Check again.',
          )}
        </Alert>
      )}
      <Button variant="outline" disabled={busy || (!receipt && !error)} onClick={() => act('check')}>
        {t(`向 ${name} 核对`, `Check with ${name}`)}
      </Button>
      {receipt && !receipt.effectsAvailable && receipt.local === 'paid' && (
        <p>
          {t(
            '请先恢复本单使用的推广或展示模块，再核对渠道并处理权益。',
            `Restore the affiliate or showcase module used by this order, then check ${name} to apply its effects.`,
          )}
        </p>
      )}
      {receipt?.local === 'paid' &&
        receipt.effectsAvailable &&
        receipt.state === 'none' &&
        !receipt.submittedAt &&
        !error && (
          <>
            <p>
              {t(
                `${name} 确认全额退款后仅扣回本单剩余积分，撤回对应佣金、必要时撤销待付提现，已打款不追回；付费展示将下架。`,
                `After ${name} confirms, unused credits from this order and its commission are reversed. Pending payouts may be declined; paid transfers are not recalled. A linked showcase is unpublished.`,
              )}
            </p>
            {provider === 'alipay' && <small>{t('支付宝只查本站退款号；不含商家后台其他退款号。', 'Alipay checks this site’s refund number only; other merchant-created numbers are not listed.')}</small>}
            {receipt.recurring && (
              <ChoiceField label={t('本单订阅权益', 'Access for this period')} value={period} change={choose} choices={[{value:'keep',label:t('保留至原到期日','Keep until original expiry')},{value:'withdraw',label:t('按其余有效账期重算到期日','Recalculate expiry from other valid periods')}]} hint={t(
                    `两种选择都不会取消 ${name} 自动续费。`,
                    `Neither choice cancels automatic renewal at ${name}.`,
                  )} />
            )}
            <Button variant="destructive" disabled={busy} onClick={() => act('submit')}>
              {t('全额退回 ', 'Refund ') + money(receipt?.amount ?? order.amount, order.currency)}
            </Button>
          </>
        )}
      {retry && !error && <>
        <p>{t('请不要再次发起退款。可核对后重试原请求，沿用原退款编号和权益处理方式。',
          'Retry the original request after checking its status. The refund ID and benefit decision stay the same.')}</p>
        <Button variant="destructive" disabled={busy} onClick={() => act('submit')}>
          {t('重试原退款请求', 'Retry original refund')}
        </Button>
      </>}
      {reply?.reason === 'insufficient_balance' ? (
        <div className="grid gap-2 text-sm leading-relaxed">
          <p>{t(
            '本单权益保留。余额充足后，先确认原交易没有退款或在途申请，再到 Creem 办理退款，随后回到这里核对。',
            'Access is unchanged. Once funds are available, check for existing or pending refunds before refunding in Creem. Then check again here.',
          )}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <a className="underline" href="https://www.creem.io/dashboard/balances" target="_blank" rel="noopener noreferrer">{t('查看可用余额', 'View available balance')}</a>
            <a className="underline" href="https://www.creem.io/dashboard/payments" target="_blank" rel="noopener noreferrer">{t('核对原交易', 'Review original payment')}</a>
          </div>
        </div>
      ) : receipt && !retry && !['none', 'unverified', 'succeeded'].includes(receipt.state) && (
        <p>
          {t(
            `不要再次发起退款。可继续核对，必要时用交易编号到 ${name} 后台处理。`,
            `Do not issue another refund. Check again, or review the charge in the ${name} Dashboard.`,
          )}
        </p>
      )}
      {receipt?.local === 'refunded' && !['succeeded', 'unverified'].includes(receipt.state) && (
        <Alert tone="danger">
          {t(
            '渠道与已入账退款不一致。已处理的权益不会自动还原，请人工对账。',
            `${name} no longer confirms the locally recorded full refund. Review it manually; applied effects are not automatically undone.`,
          )}
        </Alert>
      )}
      {effects && (
        <small className="block text-sm leading-relaxed text-muted-foreground">
          {t('本次已处理', 'Effects applied')}: {t('积分收回 ', 'Credits reversed ')}
          {effects.credits}
          {' · '}
          {t('撤回佣金 ', 'Commission reversed ')}
          {money(effects.commission, 'USD')}
          {' · '}
          {t('撤销待付提现 ', 'Pending payouts declined ')}
          {effects.rejectedWithdrawals}
          {effects.commission > 0 && (
            <>
              {' '}
              ·{' '}
              {effects.frozenCommission
                ? t('佣金冻结中已撤回', 'Frozen commission reversed')
                : t('可提佣金已撤回', 'Vested commission reversed')}
              {' · '}
              {t('已打款不追回，待未来佣金抵扣 ', 'Paid transfers unchanged; future offset ')}
              {money(effects.futureOffset ?? 0, 'USD')}
            </>
          )}
          {effects.period !== 'none' && (
            <>
              {' '}
              ·{' '}
              {effects.period === 'keep'
                ? t('保留本期权益', 'Period access retained')
                : t('已重算到期日', 'Expiry recalculated')}
              {t('，续费未更改', '; renewal unchanged')}
            </>
          )}
          {effects.showcase && <> · {t('展示已下架', 'Showcase unpublished')}</>}
        </small>
      )}
      {receipt?.local === 'refunded' && !effects && (
        <small className="block text-sm leading-relaxed text-muted-foreground">
          {t('历史退款没有逐项权益处理记录。', 'No itemized effects are available for this historical refund.')}
        </small>
      )}
    </section>
  )
}

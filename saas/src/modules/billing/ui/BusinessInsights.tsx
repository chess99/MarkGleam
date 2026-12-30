import { product } from '../../../product'
import { useState } from 'react'
import { AdminButton, AdminSelect } from '../../../components/blocks/admin-controls'
import { Alert } from '../../../components/ui/feedback'
import { AdminList, Table } from '../../../ui/AdminList'
import { Busy, stamp, useRemote, useUi } from '../../../ui/common'
import { usePeriod } from './PeriodReport'

type Subscription = {
  id: string
  userId: string
  planId: string
  status: string
  createdAt: number
  expiresAt: number
  canceledAt?: number
}
type Credit = {
  id: string
  userId: string
  status: string
  createdAt: number
  sourceId: string
  reason: string
  amount: number
  evidence: 'posted' | 'effective'
}
type Cohort = {
  signupDate: string
  registered: number
  eligible: number
  checkout: number
  paid: number
  subscribed: number
  retained: number
  consumed: number
}
const label: Record<string, string> = {
  grant: '发放',
  reserve: '预占',
  consume: '结算',
  release: '解冻',
  expire: '到期',
  refund: '退款扣回',
  revoke: '撤销',
  deduct: '扣除',
  active: '有效',
  ending: '已取消续费，本期有效',
  expired: '已到期',
}
function Cohorts() {
  const { t, state } = useUi(),
    { fields, input, valid } = usePeriod(8)
  const [days, change] = useState(7)
  const [source, setSource] = useState(''), [country, setCountry] = useState('')
  const validCountry = !country || /^[A-Z]{2}$/.test(country)
  const { value, error, reload } = useRemote<{ asOf: number; cohorts: Cohort[] }>(
    valid && validCountry ? 'actions/billing.signupCohorts' : '',
    { ...input, days, ...(source&&{source}), ...(country&&{country}) },
    state,
  )
  const ratio = (n: number, d: number) => (d ? n + ' (' + Math.round((1000 * n) / d) / 10 + '%)' : '—')
  return (
    <section className="grid min-w-0 gap-4">
      <p>
        {t(
          '按所选时区的注册日分组。每个账户从注册时刻起观察相同天数；观察未满的单列，不进入比例分母。日期范围最多 93 天。',
          'Group accounts by signup day in the selected time zone. Each account gets the same elapsed window; unfinished windows are listed separately and excluded from rates. Choose up to 93 days.',
        )}
      </p>
      {fields}
      <AdminSelect
        label={t('注册后观察天数', 'Days after signup')}
        value={String(days)}
        onChange={(v) => change(Number(v))}
        options={[1,7,30].map((n) => ({ value:String(n), label:n===1 ? t('24 小时','24 hours') : n+t(' 天',' days') }))}
      />
      <AdminSelect label={t('来源','Source')} value={source || 'all'} onChange={x=>setSource(x==='all'?'':x)}
        options={['all','google','bing','github','newsletter','partner','social','community','wechat','direct','other','unknown'].map(value=>({
          value,label:value==='all' ? t('所有来源','All sources') : value,
        }))}/>
      <label className="grid gap-1 text-sm">{t('国家（ISO 两位代码）','Country (two-letter ISO code)')}
        <input className="rounded-control border border-border bg-card px-3 py-2" value={country}
          onChange={e=>setCountry(e.target.value.toUpperCase())} maxLength={2} placeholder={t('全部国家','All countries')}/>
      </label>
      {!validCountry ? <Alert tone="danger">{t('请输入两位国家代码。','Enter a two-letter country code.')}</Alert> : !valid ? (
        <Alert tone="danger">{t('请选择有效的注册日期范围。', 'Choose a valid signup date range.')}</Alert>
      ) : error ? (
        <Alert tone="danger">
          {error.message} <AdminButton onClick={reload}>{t('重试', 'Retry')}</AdminButton>
        </Alert>
      ) : !value ? (
        <Busy />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t('截至', 'As of')} {stamp(value.asOf)} ·{' '}
            {t(
              '分母：每行已满观察窗的注册账户，每人每列最多一次。',
              'Denominator: mature accounts in each row; each account counts at most once per column.',
            )}
          </p>
          {value.cohorts.length ? (
            <Table
              columns={[
                t('注册日', 'Signup day'),
                t('全部 / 已满 / 未满', 'All / mature / pending'),
                t('创建订单', 'Checkout'),
                t('已付款', 'Paid'),
                ...(!product.lifetime ? [t('付费订阅', 'Paid subscription')] : []),
                t('仍有未全退订单', 'Retained payer'),
                ...(!product.lifetime ? [t('完成积分消费', 'Credit use')] : []),
              ]}
              rows={value.cohorts.map((c) => [
                c.signupDate,
                [c.registered, c.eligible, c.registered - c.eligible].join(' / '),
                ...(product.lifetime ? [c.checkout, c.paid, c.retained] :
                  [c.checkout, c.paid, c.subscribed, c.retained, c.consumed]).map(n => ratio(n, c.eligible)),
              ])}
            />
          ) : (
            <p>{t('所选日期内没有注册账户。', 'No accounts signed up in this period.')}</p>
          )}
        </>
      )}
      <p className="text-sm text-muted-foreground">
        {t(
          '已付款人数包含后来退款的账户。观察期结束时仍有一笔未全额退款的订单，即计入保留人数。',
          'Paid includes customers who later received a refund. Retained payers have at least one order that was not fully refunded by the end of the window.',
        )}
        {!product.lifetime && t('付费订阅按关联订阅的周期性付款统计。积分消费按成功结算人数单独统计。', ' Paid subscriptions count recurring payments linked to a subscription. Credit use counts accounts with settled usage separately.')}
      </p>
    </section>
  )
}
export function BusinessInsights({ section }: { section: 'subscriptions' | 'credits' | 'cohorts' }) {
  const { t } = useUi()
  if (section === 'cohorts') return <Cohorts />
  if (section === 'subscriptions')
    return (
      <section className="grid min-w-0 gap-4">
        <p>
          {t(
            '以本地订阅账本为准。取消续费不会提前结束已获得的本期权益。此页不访问支付渠道。',
            'Local subscription records. Stopping renewal does not end an already-granted period early. No payment provider is contacted.',
          )}
        </p>
        <AdminList<Subscription>
          operation="billing.subscriptions"
          placeholder={t('搜索订阅、账户或方案编号', 'Search subscription, account or plan ID')}
          labels={['active', 'ending', 'expired']}
          render={(items) => (
            <Table
              columns={[
                t('订阅编号', 'Subscription ID'),
                t('账户编号', 'Account ID'),
                t('方案', 'Plan'),
                t('权益状态', 'Entitlement'),
                t('建立时间', 'Created'),
                t('权益截止', 'Access ends'),
                t('取消续费时间', 'Renewal stopped'),
              ]}
              rows={items.map((r) => [
                r.id,
                r.userId,
                r.planId,
                t(label[r.status], r.status === 'ending' ? 'Renewal stopped; access continues' : r.status),
                stamp(r.createdAt),
                stamp(r.expiresAt),
                r.canceledAt ? stamp(r.canceledAt) : '—',
              ])}
            />
          )}
        />
      </section>
    )
  return (
    <section className="grid min-w-0 gap-4">
      <p>
        {t(
          '金额列是可用积分的变化。预占时扣除，成功结算可为 0；解冻退回可用部分。已生效但尚未写流水的到期项会注明，不能重复计入。',
          'Delta is the change in available credits. Reserves deduct immediately; settlement can be zero. A release returns eligible credits. Effective expirations are marked until posted and counted only once.',
        )}
      </p>
      <AdminList<Credit>
        operation="billing.creditLedger"
        placeholder={t('搜索流水、账户或来源编号', 'Search entry, account or source ID')}
        labels={['grant', 'deduct', 'reserve', 'consume', 'release', 'expire', 'refund', 'revoke']}
        render={(items) => (
          <Table
            columns={[
              t('时间', 'Time'),
              t('账户编号', 'Account ID'),
              t('类型', 'Type'),
              t('可用积分变化', 'Available delta'),
              t('原因', 'Reason'),
              t('来源编号', 'Source ID'),
              t('流水编号 / 依据', 'Entry ID / evidence'),
            ]}
            rows={items.map((r) => [
              stamp(r.createdAt),
              r.userId,
              t(label[r.status], r.status),
              r.amount > 0 ? '+' + r.amount : String(r.amount),
              r.reason,
              r.sourceId,
              <span>
                {r.id}
                <br />
                {r.evidence === 'posted'
                  ? t('已入账', 'Posted')
                  : t('到期已生效，待入账', 'Effective; not yet posted')}
              </span>,
            ])}
          />
        )}
      />
    </section>
  )
}

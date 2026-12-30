import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../../components/ui/select'
import { Alert } from '../../../components/ui/feedback'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'
import { useId, useState } from 'react'
import { Busy, money, useRemote, useUi } from '../../../ui/common'
import { Table } from '../../../ui/AdminList'

export function usePeriod(endDaysAgo = 1) {
  const { t } = useUi()
  const asDate = (n: number) => new Date(n + 8 * 3600_000).toISOString().slice(0, 10)
  const [start, setStart] = useState(() => asDate(Date.now() - (endDaysAgo + 6) * 86400_000)),
    [end, setEnd] = useState(() => asDate(Date.now() - endDaysAgo * 86400_000))
  const [zone, setZone] = useState('Asia/Shanghai')
  const zoneLabel = useId()
  const zones = [
    { value: 'Asia/Shanghai', label: t('北京时间 (UTC+8)', 'Beijing (UTC+8)') },
    { value: 'UTC', label: 'UTC' },
  ]
  const fields = (
    <div className="grid min-w-0 gap-4 sm:grid-cols-3">
      <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
        {t('开始日期', 'Start date')}
        <Input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} required />
      </label>
      <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
        {t('结束日期（含）', 'End date (inclusive)')}
        <Input type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} required />
      </label>
      <div className="grid min-w-0 gap-1.5">
        <span className="text-sm font-semibold" id={zoneLabel}>
          {t('时区', 'Time zone')}
        </span>
        <Select
          value={zone}
          items={zones}
          onValueChange={(v) => {
            if (v) setZone(v)
          }}
        >
          <SelectTrigger aria-labelledby={zoneLabel}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {zones.map((z) => (
              <SelectItem key={z.value} value={z.value}>
                {z.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
  return { fields, input: { start, end, zone }, valid: !!start && !!end && start <= end }
}
type Currency = 'USD' | 'CNY'
type Totals = {
  payments: number
  refunds: number
  buyers: number
  paid: number
  refunded: number
  net: number
  netCommission: number
  afterCommission: number
}
type Period = { start: string; end: string; registrations: number; origins: { measured: number; groups: Record<string, { label: string; count: number }[]> }; currencies: Record<Currency, Totals> }
type Report = {
  zone: string
  current: Period
  previous: Period
  contributionKnown: boolean
  comparison: { currency: Currency; netChange: number; netChangePct: number | null; signals: string[] }[]
}
export function PeriodReport() {
  const { t, state } = useUi(),
    { fields, input, valid } = usePeriod()
  const { value: r, error, reload } = useRemote<Report>(valid ? 'actions/billing.periodReport' : '', input, state)
  return (
    <article
      className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6"
    >
      <h2 className="text-xl leading-tight font-semibold tracking-tight">{t('期间经营报表', 'Period report')}</h2>
      {fields}
      <small className="block text-sm leading-relaxed text-muted-foreground">
        {t(
          '按付款和全额退款各自的入账日计算。比较期为紧邻之前的等长期间，金额按原币种分列。',
          'Payments and full refunds count on their own local posting dates. Comparison is the preceding window of equal length; currencies stay separate.',
        )}
      </small>
      {!valid && (
        <Alert tone="danger">
          {t(
            '请输入有效日期，结束日期不能早于开始日期。',
            'Enter both dates. The end date cannot precede the start.',
          )}
        </Alert>
      )}
      {error && (
        <Alert tone="danger">
          {error.message}{' '}
          <Button variant="outline" onClick={reload}>
            {t('重试', 'Retry')}
          </Button>
        </Alert>
      )}
      {valid && !r && !error && <Busy />}
      {r && (
        <>
          <p>
            {r.current.start} → {r.current.end} · {r.zone} · {t('注册人数', 'Signups')} {r.current.registrations}
            <br />
            <small className="block text-sm leading-relaxed text-muted-foreground">
              {t('对比', 'Compared with')} {r.previous.start} → {r.previous.end} · {t('注册人数', 'Signups')}{' '}
              {r.previous.registrations}
            </small>
          </p>
          <Table
            columns={[
              t('币种', 'Currency'),
              t('付款 / 人数', 'Payments / buyers'),
              t('收款额', 'Gross paid'),
              t('退款笔数 / 金额', 'Refunds / amount'),
              t('净收款', 'Net receipts'),
              t('较上期', 'Vs prior net'),
              ...(r.contributionKnown ? [t('净佣金成本', 'Net commission')] : []),
            ]}
            rows={r.comparison.map((c) => {
              const b = r.current.currencies[c.currency],
                m = (x: number) => money(x, c.currency)
              return [
                c.currency,
                b.payments + ' / ' + b.buyers,
                m(b.paid),
                b.refunds + ' / ' + m(b.refunded),
                m(b.net),
                m(c.netChange) + (c.netChangePct === null ? '' : ' (' + c.netChangePct.toFixed(1) + '%)'),
                ...(r.contributionKnown ? [m(b.netCommission)] : []),
              ]
            })}
          />
          <details className="space-y-3 rounded-lg border border-border p-4">
            <summary className="cursor-pointer font-medium">
              {t('注册来源（匿名统计，可在隐私页关闭）', 'Signup sources (anonymous, opt-out in Privacy)')} · {r.current.origins.measured} / {r.current.registrations}
            </summary>
            <p className="text-sm text-muted-foreground">
              {t('分母包含全部注册。每项列出前 10 类，未开启统计及历史账户不补录。', 'Denominator includes all signups. Top 10 per dimension; no backfill for unmeasured or historical signups.')}
            </p>
            <Table
              columns={[t('维度', 'Dimension'), t('来源与人数', 'Category / signups')]}
              rows={Object.entries(r.current.origins.groups).map(([key, items]) => [
                ({ source: t('推广来源', 'UTM source'), medium: t('推广媒介', 'UTM medium'), campaign: t('推广活动', 'UTM campaign'), term: t('推广关键词', 'UTM term'), content: t('推广内容', 'UTM content'), referrer: t('来路类别', 'Referrer type'), country: t('国家代码', 'Country code') } as Record<string, string>)[key] ?? key,
                items.map(({ label, count }) => label + ' (' + count + ')').join(', ') || '0',
              ])}
            />
          </details>
          {r.comparison.flatMap((c) =>
            c.signals.map((s) => (
              <p key={c.currency + s} role="status">
                {c.currency} ·{' '}
                {s === 'refunds-exceed-payments'
                  ? t('本期退款额高于收款额', 'Refunds exceeded receipts this period')
                  : t('上期有收款，本期尚无收款', 'Payments in the prior period, none in this one')}
              </p>
            )),
          )}
          <small className="block text-sm leading-relaxed text-muted-foreground">
            {t(
              '净收款为收款额减去退款额，未扣除支付手续费、运营成本和税费。',
              'Net receipts are payments less refunds, before processing fees, operating costs and taxes.',
            )}
            {r.contributionKnown && t('净佣金成本为计提额减去冲回额，打款时不再计费。', ' Net commission is accrued commission less reversals. Payouts are not counted twice.')}
          </small>
        </>
      )}
    </article>
  )
}

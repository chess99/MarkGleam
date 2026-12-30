import { ChoiceField } from '../../../components/blocks/editorial-fields'
import { Button } from '../../../components/ui/button'
import { Input, Textarea } from '../../../components/ui/input'
import { useState } from 'react'
import { AdminList, Table } from '../../../ui/AdminList'
import { Copy, Modal, Send, Status, money, request, stamp, useRemote, useUi, values } from '../../../ui/common'
import type { AffiliateState } from '../domain/model'
import { usePeriod } from '../../billing/ui/PeriodReport'

export type Withdrawal = AffiliateState['withdrawals'][number] & { email?: string; transferReference?: string }

type Application = {
  id: string
  userId: string
  reason: string
  status: string
  note?: string
  signups?: number
  buyers?: number
}
type Channel = { id: string; label: string; status: string }
type Portal = {
  application: Application | null
  channels: Channel[]
  stats: Record<string, { signups: number; orders: number; buyers: number }>
}
export function PartnerPortal() {
  const { t, run, state, origin, en, busy } = useUi('affiliate.channelState')
  const { value: p, error, reload } = useRemote<Portal>('actions/affiliate.portal', {}, state)
  return (
    <section
      className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6"
    >
      <h2 className="text-xl leading-tight font-semibold tracking-tight">{t('渠道推广', 'Partner channels')}</h2>
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-destructive">
          {error.message}
          <Button variant="outline" onClick={reload}>
            {t('重新加载', 'Reload')}
          </Button>
        </div>
      )}
      {p?.application && (
        <p>
          <Status value={p.application.status} /> {p.application.note}
        </p>
      )}
      {p && (!p.application || p.application.status === 'rejected') && (
        <details>
          <summary className="cursor-pointer font-semibold text-accent-foreground">{t('申请专属渠道链接','Apply for partner links')}</summary>
          <p className="my-3 text-sm text-muted-foreground">
            {t('专属链接可分别统计不同渠道的注册和购买。个人邀请链接无需申请。','Track signups and purchases by channel. Your personal referral link needs no application.')}
          </p>
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              const { reason } = values(e)
              void run('affiliate.apply', { reason })
            }}
          >
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('准备在哪些渠道推广？', 'Where will you promote?')}
              <Textarea name="reason" required maxLength={400} />
            </label>
            <Send operation="affiliate.apply">{t('提交渠道申请', 'Apply for channel links')}</Send>
          </form>
        </details>
      )}
      {p?.application?.status === 'approved' && (
        <>
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              const { label } = values(e)
              void run('affiliate.channel', { label })
            }}
          >
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('渠道名称', 'Channel name')}
              <Input
                required
                maxLength={60}
                name="label"
                placeholder={t('例如：每周简报', 'e.g. Weekly newsletter')}
              />
            </label>
            <Send operation="affiliate.channel">{t('创建渠道链接', 'Create channel link')}</Send>
          </form>
          {p.channels.map((c) => {
            const url = origin + (en ? '' : '/zh') + '/sign-up?ref=' + encodeURIComponent(c.id),
              stats = p.stats[c.id]
            return (
              <article
                className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6"
                key={c.id}
              >
                <b>{c.label}</b>
                <small className="block text-sm leading-relaxed text-muted-foreground">
                  {t(
                    '注册 / 付费人数 / 付款笔数（含后来退款）',
                    'Signups / paying users / payments (including later refunds)',
                  )}
                  : {stats?.signups ?? 0} / {stats?.buyers ?? 0} / {stats?.orders ?? 0}
                </small>
                {c.status === 'active' ? (
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                    <code className="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1 font-mono text-xs">
                      {url}
                    </code>
                    <Copy value={url} />
                  </div>
                ) : (
                  <small className="block text-sm leading-relaxed text-muted-foreground">
                    {t('已暂停新注册归因', 'New signup attribution paused')}
                  </small>
                )}
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run('affiliate.channelState', { id: c.id, active: c.status !== 'active' })}
                >
                  {c.status === 'active' ? t('暂停链接', 'Pause link') : t('恢复链接', 'Resume link')}
                </Button>
              </article>
            )
          })}
        </>
      )}
      {p?.application?.status === 'approved' && <small className="block text-sm leading-relaxed text-muted-foreground">
        {t(
          '首次有效邀请保留 30 天，注册时确认。暂停渠道不影响已邀请的账户。',
          'The first valid referral is kept for 30 days and confirmed at signup. Pausing a link preserves existing referrals.',
        )}
      </small>}
    </section>
  )
}

export function PartnerReview() {
  const { t, run } = useUi(),
    [item, set] = useState<Application>()
  return (
    <section
      className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6"
    >
      <h2 className="text-xl leading-tight font-semibold tracking-tight">
        {t('渠道合作申请', 'Partner applications')}
      </h2>
      <AdminList<Application>
        operation="affiliate.applications"
        labels={['pending', 'approved', 'rejected']}
        placeholder={t('搜索申请或账户编号', 'Search application or account')}
        render={(rows) => (
          <Table
            columns={[
              t('账户', 'Account'),
              t('推广计划', 'Planned promotion'),
              t('账户累计渠道注册 / 付费人数', 'Lifetime channel signups / paying users'),
              t('审核状态', 'Review'),
              t('操作', 'Action'),
            ]}
            rows={rows.map((a) => [
              a.userId,
              a.reason,
              (a.signups ?? 0) + ' / ' + (a.buyers ?? 0),
              <>
                <Status value={a.status} /> {a.note}
              </>,
              a.status === 'pending' ? (
                <Button variant="outline" onClick={() => set(a)}>
                  {t('审核申请', 'Review application')}
                </Button>
              ) : (
                ''
              ),
            ])}
          />
        )}
      />
      {item && (
        <Modal title={t('审核渠道合作', 'Review partnership')} close={() => set(undefined)}>
          <p>{item.reason}</p>
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              const { decision, note } = values(e)
              void run(
                'affiliate.review',
                { id: item.id, approve: decision === 'approve', ...(note && { note }) },
                () => set(undefined),
              )
            }}
          >
            <ChoiceField label={t('审核结果', 'Decision')} name="decision" defaultValue="approve" choices={[{value:'approve',label:t('通过','Approve')},{value:'reject',label:t('退回','Return')}]} />
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('审核说明（退回时必填）', 'Review note (required for return)')}
              <Input name="note" maxLength={240} />
            </label>
            <Send operation="affiliate.review">{t('保存审核决定', 'Save decision')}</Send>
          </form>
        </Modal>
      )}
    </section>
  )
}
type Line = {
  orderId: string
  planId: string
  saleAmount: number
  currency: 'USD' | 'CNY'
  channel: string | null
  commission: number
  paidOut: number
  availableAt: number
  status: string
}
export function CommissionLines({ mine = false }: { mine?: boolean }) {
  const { t } = useUi()
  const states: Record<string, string> = {
    ineligible: t('不计佣', 'Ineligible'),
    accrued: t('已解冻', 'Accrued'),
    frozen: t('冻结', 'Frozen'),
    reversed: t('退款冲回', 'Reversed'),
    'partly-paid': t('部分已付', 'Partly paid'),
    'paid-out': t('已打款', 'Paid out'),
  }
  return (
    <section
      className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6"
    >
      <h2 className="text-xl leading-tight font-semibold tracking-tight">{t('佣金明细', 'Commission lines')}</h2>
      <small className="block text-sm leading-relaxed text-muted-foreground">
        {mine ? t('订单退款时会扣回对应佣金。已打款的部分从可提现余额中抵扣。','Refunds reverse the commission. Amounts already paid out are deducted from your available balance.') : t(
          '每个订单对应一项商品。已打款仅含有分摊凭据的金额；旧打款只在提现记录中显示。已打款后退款仍保留打款记录，从同币种余额抵扣。',
          'One product per order. Paid out shows documented allocations only; older unallocated payouts stay in payout history. Refunded commissions already paid are offset in the same currency.',
        )}
      </small>
      <AdminList<Line>
        operation={mine ? 'affiliate.myLines' : 'affiliate.lines'}
        placeholder={t('搜索渠道、商品或订单', 'Search channel, product or order')}
        render={(rows) => (
          <Table
            columns={[
              t('订单 / 商品', 'Order / product'),
              t('注册渠道', 'Signup channel'),
              t('成交额', 'Sale'),
              t('计提 / 已打款', 'Accrued / paid out'),
              t('佣金状态', 'Commission status'),
            ]}
            rows={rows.map((r) => [
              <div>
                {r.planId}
                <small className="block text-sm leading-relaxed text-muted-foreground">{r.orderId}</small>
              </div>,
              r.channel ?? t('普通邀请', 'Direct referral'),
              money(r.saleAmount, r.currency),
              r.commission ? money(r.commission) + ' / ' + money(r.paidOut) : '—',
              <div>
                {states[r.status]}
                {r.status === 'frozen' && (
                  <small className="block text-sm leading-relaxed text-muted-foreground">
                    {stamp(r.availableAt)}
                  </small>
                )}
              </div>,
            ])}
          />
        )}
      />
    </section>
  )
}

export function MarkPayout({ payout: w }: { payout: Withdrawal }) {
  const { t, run, busy } = useUi('affiliate.decide'),
    [open, set] = useState(false)
  return (
    <>
      <Button variant="outline" onClick={() => set(true)}>
        {t('处理提现', 'Review payout')}
      </Button>
      {open && (
        <Modal close={() => set(false)} title={t('核对线下打款', 'Reconcile manual payout')}>
          <div className="grid gap-1 rounded-control bg-muted p-4">
            <strong className="text-2xl tabular-nums">{money(w.amount)} USD</strong>
            <span className="break-all font-mono text-sm">{w.account}</span>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t(
              '此操作不会转账。请先在线下确认打款成功，再登记相应流水号。',
              'This does not send funds. Confirm the external transfer first, then record its reference.',
            )}
          </p>
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              const { reference } = values(e)
              void run('affiliate.decide', { id: w.id, approve: true, reference }, () => set(false))
            }}
          >
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('线下打款流水号', 'External transfer reference')}
              <Input required maxLength={120} name="reference" />
            </label>
            <Send operation="affiliate.decide">{t('登记已打款', 'Record completed transfer')}</Send>
          </form>
          <Button
            variant="outline"
            className="text-destructive"
            disabled={busy}
            onClick={() => void run('affiliate.decide', { id: w.id, approve: false }, () => set(false))}
          >
            {t('退回未付款申请', 'Return unpaid request')}
          </Button>
        </Modal>
      )}
    </>
  )
}

const csv = (v: unknown) => {
  let s = String(v ?? '')
  if (/^[\s]*[=+@-]|^[\t\r\n]/.test(s)) s = "'" + s
  return '"' + s.replaceAll('"', '""') + '"'
}
type ExportRow = {
  id: string
  partnerId: string
  requestedAt: number
  currency: string
  amount: number
  status: string
  paidAt: number | null
  reference: string | null
}
export function PayoutExport() {
  const { t, notify } = useUi(),
    { fields, input, valid } = usePeriod(),
    [busy, set] = useState(false)
  async function download() {
    set(true)
    try {
      const { items } = (await request('actions/affiliate.payoutExport', input)) as { items: ExportRow[] }
      const records = [
        [
          'payout_id',
          'partner_id',
          'requested_utc',
          'currency',
          'amount_minor',
          'status',
          'recorded_paid_utc',
          'external_ref',
        ],
        ...items.map((r) => [
          r.id,
          r.partnerId,
          new Date(r.requestedAt).toISOString(),
          r.currency,
          r.amount,
          r.status,
          r.paidAt === null ? '' : new Date(r.paidAt).toISOString(),
          r.reference,
        ]),
      ]
      const url = URL.createObjectURL(
        new Blob(['\ufeff' + records.map((row) => row.map(csv).join(',')).join('\r\n')], {
          type: 'text/csv;charset=utf-8',
        }),
      )
      const link = document.createElement('a')
      link.href = url
      link.download = 'payouts-' + input.start + '-' + input.end + '.csv'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch (e) {
      notify((e as Error).message)
    } finally {
      set(false)
    }
  }
  return (
    <details className="min-w-0 rounded-card border border-border bg-card p-5">
      <summary className="cursor-pointer font-semibold">
        {t('导出提现核对表', 'Export payout reconciliation')}
      </summary>
      <div className="mt-4 grid min-w-0 gap-4">
        <small className="block text-sm leading-relaxed text-muted-foreground">
          {t(
            '按申请日期导出，不含收款账户或邮箱。流水时间为 UTC，金额为美元分。',
            'By request date; excludes payout accounts and emails. Timestamps are UTC and amounts are USD cents.',
          )}
        </small>
        {fields}
        <Button variant="outline" disabled={!valid || busy} onClick={() => void download()}>
          {t('下载提现 CSV', 'Download payouts CSV')}
        </Button>
      </div>
    </details>
  )
}

import { SettingsLayout as Layout } from '../../../ui/SettingsLayout'
import { PartnerPortal, CommissionLines } from './PartnerOps'
import { paperStyle } from '../../../components/blocks/document-page'
import { Input } from '../../../components/ui/input'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../../../components/ui/table'
import { useHistoryPage, Copy, Empty, Send, Status, date, money, useUi, values } from '../../../ui/common'

const heading = 'text-lg leading-snug font-bold tracking-tight'
const panel = paperStyle + ' grid gap-5'
const field = 'grid gap-1.5 text-sm font-semibold [&_input]:font-normal'

export function Rewards() {
  const {
    origin, t, en,
    state: {
      data: { referralCode, affiliate: a },
    },
    run,
  } = useUi()
  const withdrawals = useHistoryPage('withdrawals', t('提现记录', 'Payout history'))
  if (!a) return null
  const { mode, basisPoints, firstN, minimum, freezeDays } = a.policy
  const eligible =
    mode === 'all'
      ? t('全部美元订单', 'all USD orders')
      : mode === 'first'
        ? t('首笔美元订单', 'the first USD order')
        : t('前 ' + firstN + ' 笔美元订单', 'the first ' + firstN + ' USD orders')
  const invite = referralCode && origin + (en ? '' : '/zh') + '/sign-up?ref=' + encodeURIComponent(referralCode)
  const metrics = [
    [t('已邀请', 'Invited'), a.invited], [t('可提现', 'Available'), money(a.available)],
    [t('冻结中', 'On hold'), money(a.frozen)], [t('处理中', 'Pending'), money(a.pending)], [t('已提现', 'Paid'), money(a.paid)],
  ]
  return (
    <Layout title={t('邀请奖励', 'Referrals')}>
      <section className={panel}>
        <div className="grid gap-2">
          <h2 className={heading}>{t('邀请好友，获得 ' + basisPoints / 100 + '% 佣金', 'Earn ' + basisPoints / 100 + '% on referrals')}</h2>
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            {t(
              '适用于每位受邀用户的' + eligible + '。冻结期 ' + freezeDays + ' 天，满 ' + money(minimum) + ' 可提现。',
              'Applies to ' + eligible + ' per referral. Funds are held for ' + freezeDays + ' days. Minimum payout ' + money(minimum) + '.',
            )}
          </p>
        </div>
        {invite && <div className="grid gap-1.5">
          <h3 className="text-sm font-semibold">{t('个人邀请链接', 'Your referral link')}</h3>
          <div className="flex min-w-0 items-center gap-3 rounded-control bg-muted pl-3 pr-1 py-1">
            <code className="min-w-0 grow break-all font-mono text-sm">{invite}</code><Copy value={invite} />
          </div>
        </div>}
        <dl className="grid grid-cols-2 gap-x-5 gap-y-4 border-t border-border pt-4 sm:grid-cols-3 lg:grid-cols-5">
          {metrics.map(([label, value]) => <div key={label} className="min-w-0">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
          </div>)}
        </dl>
      </section>
      <PartnerPortal />
      <CommissionLines mine />
      <form className={panel}
        onSubmit={e => {
          const { account, amount } = values(e)
          void run('affiliate.withdraw', { account, amount: Math.round(+amount * 100) }, withdrawals.first)
        }}
      >
        <h2 className={heading}>{t('提现', 'Payout')}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={field}>{t('收款账户', 'Payout account')}<Input name="account" required /></label>
          <label className={field}>{t('金额（美元）', 'Amount (USD)')}
            <Input type="number" name="amount" min={minimum / 100} max={a.available / 100} step=".01" required />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Send operation="affiliate.withdraw" disabled={a.available < minimum}>{t('申请提现', 'Request payout')}</Send>
          {a.available < minimum && <p className="text-sm text-muted-foreground">
            {t('可提现余额满 ' + money(minimum) + ' 后可申请。', 'You can request a payout once your available balance reaches ' + money(minimum) + '.')}
          </p>}
        </div>
      </form>
      <section className={panel}>
        <h2 className={heading}>{t('提现记录', 'Payout history')}</h2>
        {withdrawals.items.length > 0 ? <Table>
          <TableHeader><TableRow>
            <TableHead>{t('申请日期', 'Requested')}</TableHead><TableHead>{t('金额', 'Amount')}</TableHead><TableHead>{t('状态', 'Status')}</TableHead>
          </TableRow></TableHeader>
          <TableBody>{withdrawals.items.map(w => <TableRow key={w.id}>
            <TableCell>{date(w.createdAt)}</TableCell><TableCell className="tabular-nums">{money(w.amount)}</TableCell><TableCell><Status value={w.status} /></TableCell>
          </TableRow>)}</TableBody>
        </Table> : !withdrawals.loading && <Empty>{t('暂无提现记录。', 'No payouts requested yet.')}</Empty>}
        {withdrawals.pager}
      </section>
    </Layout>
  )
}

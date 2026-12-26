import { SettingsLayout as Layout } from '../../../ui/SettingsLayout'
import { Input } from '../../../components/ui/input'
import { Send, useUi, values } from '../../../ui/common'
import { Link } from '../../../ui/navigation'

export function Redeem() {
  const {t, run} = useUi()
  return (
    <Layout title={t('兑换码','Redeem a code')}>
      <section className="grid max-w-xl gap-4 rounded-card border border-border bg-card p-6">
        <p>{t('输入收到的兑换码，确认后权益会发放到当前账户。','Enter your code to add its benefits to this account.')}</p>
        <form
          className="flex min-w-0 flex-wrap items-center gap-2"
          onSubmit={(e) => run('credits.redeem', values(e))}
        >
          <Input
            className="min-w-32 flex-1"
            aria-label={t('兑换码', 'Redemption code')}
            name="code"
            placeholder={t('兑换码', 'Redemption code')}
            required
          />
          <Send operation="credits.redeem" variant="dark">{t('兑换', 'Redeem')}</Send>
        </form>
        <Link className="font-medium text-accent-foreground" to="/settings/billing">{t('查看会员权益','View benefits')}</Link>
      </section>
    </Layout>
  )
}

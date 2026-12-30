import { SettingsLayout as Layout } from '../../../ui/SettingsLayout'
import { useState } from 'react'
import { Alert } from '../../../components/ui/feedback'
import { Input } from '../../../components/ui/input'
import { Send, useUi, values } from '../../../ui/common'
import { Link } from '../../../ui/navigation'

export function Redeem() {
  const {t, run, busy, state: { user }} = useUi('credits.redeem')
  const [redeemed, setRedeemed] = useState(false)
  return (
    <Layout title={t('兑换码','Redeem a code')}>
      <section className="grid max-w-xl gap-4 rounded-card border border-border bg-card p-6">
        <div className="grid gap-1">
          <span className="text-sm text-muted-foreground">{t('领取账户', 'Redeem for')}</span>
          <strong className="break-all">{user?.email}</strong>
        </div>
        <form
          method="post"
          className="flex min-w-0 flex-wrap items-center gap-2"
          onSubmit={e => {
            const form = e.currentTarget
            const { code } = values(e)
            void run('credits.redeem', {code:code.trim()}, () => {
              form.reset()
              setRedeemed(true)
            })
          }}
        >
          <Input
            className="min-w-32 flex-1"
            aria-label={t('兑换码', 'Redemption code')}
            name="code"
            autoComplete="off"
            spellCheck={false}
            maxLength={128}
            disabled={busy}
            onChange={() => setRedeemed(false)}
            placeholder={t('兑换码', 'Redemption code')}
            required
          />
          <Send operation="credits.redeem">{t('兑换', 'Redeem')}</Send>
        </form>
        {redeemed && <Alert tone="success">{t('兑换成功，权益已到账。','Code redeemed. Your benefits are active.')}</Alert>}
        <Link className="font-medium text-accent-foreground" to="/settings/billing">{t('查看会员权益','View benefits')}</Link>
      </section>
    </Layout>
  )
}

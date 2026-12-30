import { ChoiceField } from '../../../components/blocks/editorial-fields'
import { Promotions } from './Promotions'
import { Badge } from '../../../components/ui/feedback'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'
import { useState } from 'react'
import { Plus, Pencil } from 'lucide-react'
import { product } from '../../../product'
import type { Plan } from '../domain/model'
import { Modal, Send, money, useUi, values } from '../../../ui/common'
import { AdminList, Table } from '../../../ui/AdminList'

const cents = (text: string) => Math.round(Number(text) * 100)
export function membershipPlans(plans: Plan[] = []) {
  return plans.filter(p => p.enabled && (product.lifetime ? p.id === product.lifetime.id : p.interval !== 'once'))
}

export function MemberFields({ gift = false }: { gift?: boolean }) {
  const {
    state: { data },
    t,
  } = useUi()
  const plans = membershipPlans(data.plans)
  const canGiftLifetime = gift && !!product.lifetime
  const [duration, setDuration] = useState('lifetime')
  return (
    <>
      <ChoiceField label={t('会员套餐', 'Membership plan')} name="planId" required defaultValue={plans.length === 1 ? plans[0].id : undefined} placeholder={plans.length ? t('选择套餐', 'Choose plan') : t('当前无可用会员套餐', 'No membership plans available')} choices={plans.map(p => ({value:p.id,label:p.name+' · '+p.id+(p.credits?' · '+p.credits+' '+t('积分','credits'):'')}))} />
      {canGiftLifetime && (
        <ChoiceField label={t('赠送期限', 'Gift duration')} name="duration" required
          value={duration} change={setDuration} choices={[
            { value: 'lifetime', label: t('永久有效', 'Lifetime') },
            { value: 'limited', label: t('指定天数', 'Fixed number of days') },
          ]} />
      )}
      {(!canGiftLifetime || duration === 'limited') && <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
        {t('会员有效期（天）', 'Membership duration (days)')}
        <Input name="memberDays" type="number" min="1" max="3650" defaultValue={30} required />
      </label>}
    </>
  )
}

export function Catalog() {
  const {
    state: { data },
    t,
    run,
    notify,
  } = useUi()
  const [editing, set] = useState<string>()
  const plans = data.admin?.plans ?? data.plans ?? []
  const plan = plans.find((p) => p.id === editing)
  const intervals: Record<string, string> = {
    month: t('月付', 'Monthly'),
    year: t('年付', 'Yearly'),
    once: t('一次性', 'One-time'),
  }
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl leading-tight font-semibold tracking-tight">{t('套餐列表', 'Plans')}</h2>
        {!product.lifetime && <Button variant="default" onClick={() => set('')}>
          <Plus />
          {t('新增套餐', 'New plan')}
        </Button>}
      </div>
      <AdminList<Plan>
        operation="billing.plans"
        placeholder={t('搜索商品名称或编号', 'Search plans or IDs')}
        render={(page) => (
          <Table
            columns={[
              t('名称', 'Name'),
              t('价格', 'Price'),
              t('周期', 'Interval'),
              ...(product.lifetime ? [] : [t('积分', 'Credits')]),
              t('状态', 'Status'),
              t('操作', 'Actions'),
            ]}
            rows={page.map((p) => [
              <div>
                <b>{p.name}</b>
                <small className="block text-sm leading-relaxed text-muted-foreground">{p.id}</small>
              </div>,
              <div>
                {money(p.price)}
                {p.cnyPrice ? (
                  <small className="block text-sm leading-relaxed text-muted-foreground">
                    {money(p.cnyPrice, 'CNY')}
                  </small>
                ) : null}
              </div>,
              intervals[p.interval],
              ...(product.lifetime ? [] : [p.credits]),
              <Badge tone={p.enabled === false ? 'neutral' : 'success'}>
                {p.enabled === false ? t('下架', 'Inactive') : t('在售', 'Active')}
              </Badge>,
              <Button variant="outline" onClick={() => set(p.id)}>
                <Pencil />
                {t('编辑', 'Edit')}
              </Button>,
            ])}
          />
        )}
      />
      {!product.lifetime && <form
        className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6"
        key={[data.signupCredits, data.signupDays].join('-')}
        onSubmit={(e) => {
          const { signupCredits, signupDays } = values(e)
          void run('billing.settings', {
            signupCredits: +signupCredits,
            signupDays: +signupDays,
          })
        }}
      >
        <h2 className="text-xl leading-tight font-semibold tracking-tight">
          {t('注册赠送', 'Signup bonus')}
        </h2>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            {t('注册赠送积分', 'Signup credits')}
            <Input
              type="number"
              name="signupCredits"
              required
              min="0"
              max="1000000"
              defaultValue={data.signupCredits}
            />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            {t('有效期（天）', 'Valid for (days)')}
            <Input type="number" name="signupDays" min="1" max="3650" required defaultValue={data.signupDays} />
          </label>
        </div>
        <div>
          <Send operation="billing.settings" variant="dark">{t('保存设置', 'Save settings')}</Send>
        </div>
      </form>}
      <Promotions plans={plans} />
      {editing !== undefined && (
        <Modal close={() => set(undefined)} title={plan ? t('编辑套餐', 'Edit plan') : t('新增套餐', 'New plan')}>
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              const fields = values(e)
              if (!plan && plans.some((p) => p.id === fields.id)) {
                notify(t('此商品编号已存在', 'Plan ID already exists'))
                return
              }
              void run(
                'billing.plan',
                {
                  ...fields,
                  interval: plan?.interval ?? fields.interval,
                  enabled: fields.enabled === 'yes',
                  price: cents(fields.price),
                  credits: product.lifetime ? 0 : +fields.credits,
                  ...(!product.lifetime && { cnyPrice: cents(fields.cnyPrice) }),
                },
                () => {
                  set(undefined)
                  notify(t('套餐已保存', 'Plan saved'))
                },
              )
            }}
          >
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('套餐名称', 'Plan name')}
              <Input name="name" maxLength={80} required defaultValue={plan?.name} />
            </label>
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('商品编号', 'Plan ID')}
              <Input
                name="id"
                placeholder="example-month"
                pattern="[a-z][a-z0-9]*(-[a-z0-9]+)*"
                maxLength={32}
                readOnly={!!plan}
                defaultValue={plan?.id}
                required
              />
            </label>
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              {!product.lifetime && <><ChoiceField label={t('周期', 'Interval')} name="interval" disabled={!!plan} defaultValue={plan?.interval ?? 'once'} choices={Object.entries(intervals).map(([value,label])=>({value,label}))} />
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
                {t('积分', 'Credits')}
                <Input name="credits" type="number" min="1" max="1000000" required defaultValue={plan?.credits} />
              </label></>}
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
                {t('美元价格', 'USD price')}
                <Input
                  name="price"
                  type="number"
                  min=".01"
                  step=".01"
                  required
                  defaultValue={plan ? plan.price / 100 : undefined}
                />
              </label>
              {!product.lifetime && <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
                {t('人民币价格', 'CNY price')}
                <Input
                  name="cnyPrice"
                  type="number"
                  min="0"
                  step=".01"
                  placeholder={t('留空禁用', 'Blank to disable')}
                  defaultValue={plan?.cnyPrice ? plan.cnyPrice / 100 : undefined}
                />
              </label>}
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input
                className="size-4 accent-primary"
                type="checkbox"
                name="enabled"
                value="yes"
                defaultChecked={plan?.enabled !== false}
              />
              {t('在定价页销售', 'List on pricing page')}
            </label>
            <Send operation="billing.plan">{t('保存套餐', 'Save plan')}</Send>
          </form>
        </Modal>
      )}
    </div>
  )
}

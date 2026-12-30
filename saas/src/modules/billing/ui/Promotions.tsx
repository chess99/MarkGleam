import { ChoiceField } from '../../../components/blocks/editorial-fields'
import { Input } from '../../../components/ui/input'
import { Button } from '../../../components/ui/button'
import type { Plan } from '../domain/model'
import { stamp, useUi, values } from '../../../ui/common'
import { AdminList, Table } from '../../../ui/AdminList'

type Row={id:string;planId:string;startsAt:number;expiresAt:number;basisPoints:number;status:'active'|'paused'}
export function Promotions({plans}:{plans:Plan[]}) {
  const {t,run,busy}=useUi('billing.promoCreate', 'billing.promoState')
  const available = plans.filter(plan => plan.enabled !== false)
  return <section className="grid min-w-0 gap-4 rounded-card border border-border bg-card p-5">
    <h2 className="text-xl font-semibold">{t('商品促销码','Product promotions')}</h2>
    <p className="text-sm text-muted-foreground">{t('每码对应一个商品，每单限用一个。折扣只在建单时锁定，暂停不改已有订单。','One code per order, for one product. Pausing stops new discounted orders without changing existing quotes.')}</p>
    {available.length ? <form className="grid min-w-0 gap-3 sm:grid-cols-2" onSubmit={e=>{
      const f=values(e);void run('billing.promoCreate',{code:f.code,planId:f.plan,basisPoints:Math.round(Number(f.rate)*100),
        startsAt:f.from ? new Date(f.from).getTime():Date.now(),expiresAt:new Date(f.to).getTime()})
    }}>
      <label>{t('促销码','Promotion code')}<Input name="code" minLength={3} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9_\-]{2,31}" required /></label>
      <ChoiceField label={t('适用商品','Eligible product')} name="plan" required defaultValue={available[0].id} choices={available.map(p=>({value:p.id,label:p.name}))} />
      <label>{t('减免百分比','Percent off')}<Input name="rate" type="number" min=".01" max="99.99" step=".01" required /></label>
      <label>{t('生效时间（留空立即生效）','Starts (blank for now)')}<Input name="from" type="datetime-local" /></label>
      <label>{t('截止时间（本地时间）','Ends (local time)')}<Input name="to" type="datetime-local" required /></label>
      <Button disabled={busy} type="submit">{t('创建促销码','Create promotion')}</Button>
    </form> : <p className="text-sm text-muted-foreground">{t('先上架商品，再为它创建促销码。', 'List a product to create a promotion for it.')}</p>}
    <AdminList<Row> operation="billing.promotions" placeholder={t('搜促销码或商品','Search codes or products')} render={page=><Table columns={[
      t('促销码 / 商品','Code / product'),t('减免','Discount'),t('有效时段','Valid window'),t('状态','Status'),t('操作','Action'),
    ]} rows={page.map(row=>[row.id+' / '+row.planId,(row.basisPoints/100)+'%',<>{stamp(row.startsAt)} → {stamp(row.expiresAt)}</>,
      row.status==='active'?t('已启用','Enabled'):t('已暂停','Paused'),<Button variant="outline" disabled={busy}
        onClick={()=>void run('billing.promoState',{code:row.id,status:row.status==='active'?'paused':'active'})}>
        {row.status==='active'?t('暂停','Pause'):t('恢复','Resume')}</Button>])}/>} />
  </section>
}

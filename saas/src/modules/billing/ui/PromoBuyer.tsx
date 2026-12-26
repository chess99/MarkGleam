import { useState } from 'react'
import { Input } from '../../../components/ui/input'
import { Button } from '../../../components/ui/button'
import { paymentOptions } from './orders'
import type { Plan } from '../domain/model'
import { request, useUi } from '../../../ui/common'

type Quote={code:string; basisPoints:number; listPrice:number; listCnyPrice?:number; amount:number; cnyPrice?:number}
export function PromoBuyer({plan}:{plan:Plan}) {
  const {t,run,pay,busy,state:{providers,sandbox}}=useUi('billing.checkout')
  const [input,setInput]=useState(''),[quote,setQuote]=useState<Quote>(),[error,setError]=useState(''),[pending,wait]=useState(false)
  const price=quote && paymentOptions(providers,sandbox,{...plan,price:quote.amount,cnyPrice:quote.cnyPrice},true).price
  return <details className="rounded-control border border-border p-3 text-sm">
    <summary className="cursor-pointer font-medium">{t('有促销码？','Have a promo code?')}</summary>
    <form className="mt-3 grid gap-2" onSubmit={async e=>{
      e.preventDefault();if(pending)return
      wait(true);setError('');setQuote(undefined)
      try{setQuote(await request('actions/billing.promoQuote',{planId:plan.id,code:input}))}
      catch(err){setError((err as Error).message)}
      finally{wait(false)}
    }}>
      <Input aria-label={t('商品促销码','Product promo code')} required maxLength={32} value={input} disabled={pending} onChange={e=>{setInput(e.target.value);setQuote(undefined);setError('')}} />
      <Button variant="outline" disabled={pending} type="submit">{t('核对折后价','Check discounted price')}</Button>
    </form>
    {error&&<p role="alert" className="mt-2 text-destructive">{error}</p>}
    {quote&&<div role="status" className="mt-3 grid gap-2">
      <b>{t('本单金额','This order')}: {price || t('暂未开放','Currently unavailable')}</b>
      {plan.interval!=='once'&&<span>{t('仅本期预付，不开启渠道自动续费。','One prepaid period only. No automatic renewal.')}</span>}
      <Button disabled={busy||pending||!price} onClick={()=>void run('billing.checkout',{
        planId:plan.id,expectedPrice:quote.listPrice,expectedCredits:plan.credits,expectedCnyPrice:quote.listCnyPrice??0,
        promoCode:quote.code,expectedPromoPrice:quote.amount,expectedPromoCnyPrice:quote.cnyPrice??0
      },r=>pay(r.orderId!,r.order))}>{t('按折后价下单','Order at this price')}</Button>
    </div>}
  </details>
}

import { failure } from '../../../contracts/messages.ts'
import { catalog, requireSales } from './catalog.ts'
import { check, requireItem, type DomainState } from '../../../domain/model.ts'
import type { Order, Promotion } from './model.ts'
import { int, operation, str } from '../../../domain/operation.ts'

export const promotionInput = { promoCode:str(32), expectedPromoPrice:int(100_000_000), expectedPromoCnyPrice:int(100_000_000,0) }
export type AcceptedPromotion = {promoCode?:string;expectedPromoPrice?:number;expectedPromoCnyPrice?:number}
function normalized(raw:string) {
  const code=raw.trim().toUpperCase()
  check(/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code),failure('error.promotion.invalid'))
  return code
}
const discounted=(amount:number,bps:number)=>Math.max(1,amount-Math.floor(amount*bps/10_000))
function quote(s:DomainState,plan:{id:string;price:number;cnyPrice?:number},raw:string,now:number) {
  const code=normalized(raw), p=s.promotions?.find(v=>v.id===code)
  check(p && p.planId===plan.id && p.status==='active' && p.startsAt<=now && now<p.expiresAt,failure('error.promotion.expired'),409)
  const amount=discounted(plan.price,p.basisPoints), cnyPrice=plan.cnyPrice?discounted(plan.cnyPrice,p.basisPoints):undefined
  check(amount<plan.price || (cnyPrice && cnyPrice<plan.cnyPrice!),failure('error.promotion.tooSmall'),409)
  return {code,basisPoints:p.basisPoints,listPrice:plan.price,listCnyPrice:plan.cnyPrice,amount,cnyPrice}
}
export function applyPromotion(s:DomainState,row:Order,raw:string,now:number) {
  const {amount,cnyPrice,...discount}=quote(s,{id:row.planId,price:row.amount,cnyPrice:row.cnyPrice},raw,now)
  row.promotion=discount;row.amount=amount;row.cnyPrice=cnyPrice
}
export function matchPromotion(row:Order,a:AcceptedPromotion) {
  if(!row.promotion && !a.promoCode) {
    check(a.expectedPromoPrice===undefined && a.expectedPromoCnyPrice===undefined,failure('error.promotion.missing'),409);return
  }
  check(row.promotion && a.promoCode && normalized(a.promoCode)===row.promotion.code &&
    a.expectedPromoPrice===row.amount && a.expectedPromoCnyPrice===(row.cnyPrice??0),
    failure('error.promotion.quoteChanged'),409)
}
export const promotionActions=[
  operation('admin','billing.promoCreate','创建单个商品的限时促销码',
    {code:str(32),planId:str(32),basisPoints:int(9999),startsAt:int(8640000000000000,0),expiresAt:int(8640000000000000)}, {},
    (s,{now},a)=>{
      const id=normalized(a.code)
      requireItem(catalog(s).find(p=>p.enabled && p.id===a.planId))
      check(a.expiresAt>Math.max(now,a.startsAt),failure('error.promotion.invalidExpiry'))
      check(!s.promotions?.some(p=>p.id===id),failure('error.promotion.duplicate'),409)
      const p:Promotion={id,planId:a.planId,basisPoints:a.basisPoints,startsAt:a.startsAt,expiresAt:a.expiresAt,status:'active',createdAt:now}
      ;(s.promotions??=[]).push(p)
      return {id}
    }),
  operation('admin','billing.promoState','暂停或恢复商品促销码',{code:str(32),status:str(6,['active','paused'])},{},
    (s,_c,a)=>{
      const p=requireItem(s.promotions?.find(p=>p.id===normalized(a.code)))
      p.status=a.status==='paused'?'paused':'active';return {id:p.id,status:p.status}
    }),
  operation('user','billing.promoQuote','确认商品本次订单折后价，不创建订单',{planId:str(32),code:str(32)},{},
    (s,ctx,a)=>{
      requireSales(ctx)
      return quote(s,requireItem(catalog(s,ctx.providers?.cnyPrices).find(p=>p.id===a.planId && p.enabled)),a.code,ctx.now)
    },
    {read:true}),
]

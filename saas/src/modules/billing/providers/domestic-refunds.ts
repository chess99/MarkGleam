import type { StripeRefundRecord } from '../domain/model.ts'
import { aliRequest, cents, wxRequest } from './domestic-client.ts'
import { ensure, object, string } from '../../../providers/http.ts'
import type { ProviderEnv } from '../../../providers/types.ts'

export type DomesticChannel='wechat'|'alipay'
export const domesticChannel=(p:string):p is DomesticChannel=>p==='alipay'||p==='wechat'
export const domesticAccount=(env:ProviderEnv,p:DomesticChannel)=>JSON.stringify(p==='wechat'?[env.WECHAT_APP_ID,env.WECHAT_MCH_ID]:[env.ALIPAY_APP_ID,env.ALIPAY_SELLER_ID])
// 商户退款号可由原单重建；即便恢复较早的本地备份，也不会换号请求第二笔退款。
export const domesticRefundKey=(number:string)=>'TB'+number
function bound(ok:unknown):asserts ok {ensure(ok,'渠道退款与本站收款绑定不符，需要人工核对',409)}
const aliAmount=(value:unknown)=>cents(string(value))
const cny=(row:Record<string,unknown>)=>['trans_currency','settle_currency','refund_currency','currency'].every(k=>row[k]===undefined || row[k]==='CNY')
export async function checkDomestic(env:ProviderEnv,p:DomesticChannel,number:string,tx:string,total:number):Promise<{state:StripeRefundRecord['state'];account:string;gross:number;proofId?:string}>{
  bound(/^[a-f0-9]{32}$/.test(number) && /^[0-9]{1,64}$/.test(tx) && Number.isSafeInteger(total)&&total>0)
  const account=domesticAccount(env,p), id=domesticRefundKey(number)
  const result=(state:StripeRefundRecord['state'],proofId?:string)=>({state,account,gross:total,proofId})
  if(p==='wechat'){
    const {response,reply:t}=await wxRequest(env,'GET','/v3/pay/transactions/id/'+tx+'?mchid='+encodeURIComponent(env.WECHAT_MCH_ID!))
    const amount=object(t.amount)
    bound(response.ok && t.transaction_id===tx && t.out_trade_no===number && t.mchid===env.WECHAT_MCH_ID && t.appid===env.WECHAT_APP_ID &&
      ['NATIVE','MWEB'].includes(String(t.trade_type)) && amount.currency==='CNY' && amount.total===total)
    if(amount.payer_total!==total || amount.payer_currency&&amount.payer_currency!=='CNY') return result('review')
    const {response:res,reply:r}=await wxRequest(env,'GET','/v3/refund/domestic/refunds/'+id)
    if(res.status===404 && r.code==='RESOURCE_NOT_EXISTS') return result(t.trade_state==='SUCCESS'?'none':'review')
    bound(res.ok && r.transaction_id===tx && r.out_trade_no===number && r.out_refund_no===id && typeof r.refund_id==='string' && !!r.refund_id)
    const a=object(r.amount); bound(a.currency==='CNY' && a.total===total && a.payer_total===total)
    if(r.status==='SUCCESS'){
      bound(Number.isSafeInteger(a.refund)&&Number(a.refund)>0&&Number(a.refund)<=total && Number.isSafeInteger(a.payer_refund)&&Number(a.payer_refund)>=0)
      if(Number(a.refund)<total) return result('partial',r.refund_id)
      return result(a.payer_refund===total?'succeeded':'review',r.refund_id)
    }
    return result(r.status==='PROCESSING'?'pending':r.status==='CLOSED'?'failed':'review',r.refund_id)
  }
  const order={trade_no:tx,out_trade_no:number}
  const t=await aliRequest(env,'alipay.trade.query',order)
  bound(t.code==='10000' && t.trade_no===tx && t.out_trade_no===number && cny(t) && aliAmount(t.total_amount)===total)
  if(t.seller_id!==undefined)bound(t.seller_id===env.ALIPAY_SELLER_ID)
  // 仅支持纯人民币、无渠道券或跨币种汇兑的首发订单。
  if(t.buyer_pay_amount===undefined || aliAmount(t.buyer_pay_amount)!==total) return result('review')
  const r=await aliRequest(env,'alipay.trade.fastpay.refund.query',{...order,out_request_no:id})
  const eligible=t.trade_status==='TRADE_SUCCESS'
  const absent=r.code==='40004' && ['ACQ.TRADE_NOT_EXIST','TRADE_NOT_EXIST'].includes(String(r.sub_code))
  const empty=r.code==='10000' && ['refund_status','out_request_no','refund_amount','trade_no','out_trade_no','total_amount'].every(k=>r[k]===undefined)
  if(absent||empty)return result(eligible?'none':'review')
  bound(r.code==='10000' && r.trade_no===tx && r.out_trade_no===number && r.out_request_no===id && cny(r) && aliAmount(r.total_amount)===total)
  if(r.refund_status!=='REFUND_SUCCESS')return result('review',id)
  const actual=aliAmount(r.refund_amount)
  return result(actual===total?'succeeded':actual>0&&actual<total?'partial':'review',id)
}

export async function submitDomestic(env:ProviderEnv,p:DomesticChannel,number:string,tx:string,gross:number,key:string){
  bound(key===domesticRefundKey(number))
  if(p==='wechat'){
    const {response}=await wxRequest(env,'POST','/v3/refund/domestic/refunds',JSON.stringify({transaction_id:tx,out_refund_no:key,
      amount:{refund:gross,total:gross,currency:'CNY'}}))
    ensure(response.ok,'微信支付未确认受理退款')
  } else {
    const r=await aliRequest(env,'alipay.trade.refund',{trade_no:tx,out_trade_no:number,out_request_no:key,refund_amount:Math.floor(gross/100)+'.'+String(gross%100).padStart(2,'0')})
    ensure(r.code==='10000','支付宝未确认受理退款')
  }
}

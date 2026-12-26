import { payInvoice } from '../domain/commerce.ts'
import { expire } from '../domain/credits.ts'
import { log } from '../../../domain/model.ts'
import { ensure, first, object, post, string } from '../../../providers/http.ts'
import type { Mutate, ProviderEnv } from '../../../providers/types.ts'

const mode = (env:ProviderEnv)=>env.PAYMENT_TEST_MODE==='true'?'test':'prod'
const base = (env:ProviderEnv)=>mode(env)==='test'?'https://test-api.creem.io/v1/':'https://api.creem.io/v1/'
const id = (v:unknown)=>typeof v==='string'? v : string(object(v).id)
function match(v:unknown):asserts v { ensure(v,'Creem 订阅商品、交易或本地绑定不符',409) }
async function read(env:ProviderEnv, path:string) {
  const r=await fetch(base(env)+path,{method:'GET',headers:{'x-api-key':env.CREEM_API_KEY!},redirect:'error',signal:AbortSignal.timeout(12000)})
  ensure(r.ok,'暂不能核实 Creem 订阅记录')
  return object(await r.json())
}
export async function creemProduct(env:ProviderEnv, product:string, amount:number, interval:string) {
  const p=await read(env,'products/'+encodeURIComponent(product))
  match(p.id===product && p.mode===mode(env) && p.billing_type==='recurring' && p.currency==='USD' &&
    p.price===amount && p.billing_period===(interval==='month'?'every-month':'every-year') &&
    p.status==='active' && !p.trial_period_days)
}
function status(s:Record<string,unknown>) {
  const v=s.status
  if(v==='scheduled_cancel'||v==='canceled'||v==='cancelled'||v==='expired') return 'stopped'
  if(v==='active') return 'active'
  return 'unchanged'
}
async function sync(env:ProviderEnv,mutate:Mutate,orderId:string,subId:string,binding:string) {
  const proof=await read(env,'subscriptions?subscription_id='+encodeURIComponent(subId))
  const meta=object(proof.metadata)
  match(proof.mode===mode(env) && proof.id===subId && meta.orderId===orderId && meta.tenonBinding===binding)
  return mutate((s,ctx)=>{
    const first=s.orders.find(x=>x.id===orderId)
    const sub=s.subscriptions.find(x=>x.providerBinding?.id===subId && x.providerBinding.orderId===orderId)
    match(first?.checkout?.provider==='creem' && first.checkout.key===binding && first.subscriptionId===sub?.id && sub)
    if(ctx.user)match(first.userId===ctx.user.id)
    const next=status(proof)
    if(next==='stopped' && sub.canceledAt===undefined){
      sub.canceledAt=ctx.now;log(s,sub.userId,ctx.now,{kind:'subscription.renewalStopped',resourceId:sub.id}, { provider: 'Creem' }, 'title.stopped')
    } else if(next==='active' && sub.canceledAt!==undefined) {
      delete sub.canceledAt;log(s,sub.userId,ctx.now,{kind:'subscription.renewalResumed',resourceId:sub.id}, { provider: 'Creem' })
    }
    return {status:next}
  },{orderId,settlement:true})
}

export async function creemEvent(env:ProviderEnv,mutate:Mutate,type:unknown,sub:Record<string,unknown>) {
  if(type==='checkout.completed' && sub.subscription && sub.metadata && object(sub.metadata).tenonBinding) {
    const meta=object(sub.metadata), orderId=string(meta.orderId), key=string(meta.tenonBinding), session=string(sub.id)
    match(sub.request_id===orderId && sub.mode===mode(env))
    const accepted=await read(env,'checkouts?checkout_id='+encodeURIComponent(session))
    match(accepted.id===session && accepted.request_id===orderId && accepted.mode===mode(env) && accepted.status==='completed' &&
      id(accepted.subscription)===id(sub.subscription))
    await mutate((s,c)=>{
      match(!c.user)
      const o=s.orders.find(r=>r.id===orderId)
      match(o?.checkout?.provider==='creem' && o.checkout.automatic && o.checkout.key===key &&
        o.checkout.creemProduct===id(accepted.product) && (!o.checkout.sessionId || o.checkout.sessionId===session))
      o.checkout.sessionId=session
    },{orderId,settlement:true})
    return true
  }
  if(typeof type!=='string' || !type.startsWith('subscription.'))return false
  if(!sub.metadata || typeof sub.metadata!=='object')return true
  const meta=object(sub.metadata)
  if(!meta.tenonBinding)return true // 同商户的其他应用
  const orderId=string(meta.orderId), binding=string(meta.tenonBinding), subId=string(sub.id)
  match(sub.mode===mode(env))
  const o=await mutate((s,ctx)=>{
    match(!ctx.user)
    const first=s.orders.find(r=>r.id===orderId)
    match(first?.checkout?.automatic && first.checkout.provider==='creem' && first.checkout.key===binding &&
      first.checkout.sessionId && first.checkout.creemProduct)
    return { session:first.checkout.sessionId, product:first.checkout.creemProduct, amount:first.amount,
      interval:first.interval, sub:first.subscriptionId }
  },{orderId,settlement:true})
  if(type!=='subscription.paid'){
    if(['subscription.scheduled_cancel','subscription.canceled','subscription.expired','subscription.active'].includes(type)){
      // 首期未入账前的 active 通知不发货；已停用的通知如先于首期则请求渠道稍后重送。
      if(!o.sub && type==='subscription.active')return true
      await sync(env,mutate,orderId,subId,binding)
    }
    return true
  }
  const txn=object(sub.last_transaction), txnId=string(txn.id), product=object(sub.product)
  match(sub.last_transaction_id===txnId && txn.subscription===subId && txn.type==='invoice' &&
    txn.mode===mode(env) && txn.status==='paid' && txn.currency==='USD' && txn.amount===o.amount &&
    !txn.discount_amount && !txn.refunded_amount && Number.isSafeInteger(txn.amount_paid) &&
    Number(txn.amount_paid)===o.amount+Number(txn.tax_amount??0) && Number(txn.tax_amount??0)>=0 &&
    product.id===o.product && product.currency==='USD' && product.price===o.amount &&
    product.billing_period===(o.interval==='month'?'every-month':'every-year') &&
    Array.isArray(sub.items) && sub.items.length===1 && first(sub.items).product_id===o.product && first(sub.items).units===1 &&
    Number.isSafeInteger(txn.period_start) && Number.isSafeInteger(txn.period_end) &&
    Number(txn.period_start)===Date.parse(string(sub.current_period_start_date)) &&
    Number(txn.period_end)===Date.parse(string(sub.current_period_end_date)))
  // 每次按持久的首次结账记录确定首期，不能把先到的续费通知误当首期。签名的旧周期可独立补录。
  const checkout=await read(env,'checkouts?checkout_id='+encodeURIComponent(o.session)), original=object(checkout.order)
  match(checkout.mode===mode(env) && checkout.id===o.session && checkout.status==='completed' &&
    checkout.request_id===orderId && id(checkout.subscription)===subId && id(checkout.product)===o.product)
  const initial=string(original.transaction)===txnId
  await mutate((s,ctx)=>{
    match(!ctx.user)
    expire(s,ctx.now)
    payInvoice(s,{orderId,binding,creemId:subId,invoiceId:'creem:'+txnId,reference:'creem:'+txnId,amount:o.amount,
      start:Number(txn.period_start),end:Number(txn.period_end),interval:o.interval,initial},ctx.now)
  },{orderId,invoiceId:'creem:'+txnId,settlement:true})
  return true
}

export async function cancelCreem(env:ProviderEnv,mutate:Mutate) {
  const b=await mutate((s,ctx)=>{
    ensure(ctx.user && !ctx.machine && !ctx.sandbox,'请使用本人账户',403)
    const sub=s.subscriptions.find(r=>r.userId===ctx.user?.id)
    ensure(sub?.providerBinding?.provider==='creem','没有 Creem 自动续费订阅',409)
    return sub.providerBinding
  },{subscription:true})
  const key=await mutate((s,ctx)=>{
    const o=s.orders.find(r=>r.id===b.orderId && r.userId===ctx.user?.id)
    match(o?.checkout?.provider==='creem' && o.checkout.creemSubscription===b.id)
    return o.checkout.key
  },{orderId:b.orderId})
  // 取消修改的是渠道侧的续费设置；先读再写，响应丢失也按同一订阅重新核验，不新建或修改付款。
  const already=await sync(env,mutate,b.orderId,b.id,key)
  if(already.status==='stopped')return already
  ensure(already.status==='active','订阅状态尚待商户确认',409)
  try {
    await post(base(env)+'subscriptions/'+encodeURIComponent(b.id)+'/cancel',{'x-api-key':env.CREEM_API_KEY!},{mode:'scheduled'})
  } catch { /* 只以独立查询结果更新本地状态。 */ }
  const result=await sync(env,mutate,b.orderId,b.id,key)
  ensure(result.status==='stopped','渠道还未确认期末取消，请稍后核对',409)
  return result
}

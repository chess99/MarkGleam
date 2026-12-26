import { checkTransaction } from './creem-amounts.ts'
import { creemRefundReply, type CreemRefundSubmission, type CreemRefundTransaction } from './creem-refund.ts'
import { checkDomestic, domesticAccount, domesticChannel, domesticRefundKey, submitDomestic, type DomesticChannel } from './domestic-refunds.ts'
import { applyRefund, refundInput, refundStatus, type RefundAction } from './refund.ts'
import type { Context, DomainState } from '../../../domain/model.ts'
import type { RefundPeriod, StripeRefundRecord } from '../domain/model.ts'
import { ensure, first, object, postResponse, string } from '../../../providers/http.ts'
import { paypalCents, paypalClient } from './paypal.ts'
import type { Mutate, ProviderEnv } from '../../../providers/types.ts'

type Channel = 'paypal' | 'creem' | DomesticChannel
type State = StripeRefundRecord['state']
function match(ok: unknown): asserts ok { ensure(ok, '渠道交易、金额或商户与订单不符，请人工核对', 409) }
function creemApi(env: ProviderEnv) {
  const base = env.PAYMENT_TEST_MODE === 'true' ? 'https://test-api.creem.io/v1/' : 'https://api.creem.io/v1/'
  const headers = { 'x-api-key':env.CREEM_API_KEY! }
  return {
    async read(path:string) {
      const r = await fetch(base+path,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(12000)})
      ensure(r.ok,'未能读取 Creem 交易')
      return object(await r.json())
    },
    async refund(tx: CreemRefundTransaction) {
      const response = await postResponse(base+'refunds', headers, {transaction_id: tx.id})
      return creemRefundReply(response, tx)
    },
  }
}
type Evidence = { state:State; account:string; gross:number; proofId?:string; transaction?:CreemRefundTransaction }
async function check(env:ProviderEnv, provider:Channel, orderId:string, session:string, txId:string, baseAmount:number, recurring?:{subscription:string; source:string}):Promise<Evidence> {
  if(domesticChannel(provider))return checkDomestic(env,provider,session,txId,baseAmount)
  if (provider === 'paypal') {
    const pp=await paypalClient(env), o=await pp.read('/v2/checkout/orders/'+encodeURIComponent(session))
    match(o.id===session && o.status==='COMPLETED' && o.intent==='CAPTURE' && Array.isArray(o.purchase_units) && o.purchase_units.length===1)
    const u=first(o.purchase_units), captures=object(u.payments).captures
    match(u.custom_id===orderId && paypalCents(u.amount)===baseAmount && Array.isArray(captures) && captures.length===1)
    const c=first(captures), merchant=string(object(u.payee).merchant_id)
    match(c.id===txId && paypalCents(c.amount)===baseAmount)
    const t=await pp.read('/v2/payments/captures/'+encodeURIComponent(txId))
    match(t.id===txId && paypalCents(t.amount)===baseAmount)
    const state = t.status==='REFUNDED' ? 'succeeded' : t.status==='PARTIALLY_REFUNDED' ? 'partial' :
      t.status==='COMPLETED' ? 'none' : 'review'
    return { state, account:merchant, gross:baseAmount }
  }
  const api=creemApi(env), c=await api.read('checkouts?checkout_id='+encodeURIComponent(session))
  const mode=env.PAYMENT_TEST_MODE==='true'?'test':'prod'
  match(c.id===session && c.mode===mode && c.request_id===(recurring?.source??orderId) && c.status==='completed' && (recurring ? (typeof c.subscription==='string'?c.subscription:object(c.subscription).id)===recurring.subscription : !c.subscription))
  const o=object(c.order), t=await api.read('transactions?transaction_id='+encodeURIComponent(txId))
  match(t.id===txId && t.mode===mode)
  let gross: number
  if(recurring) {
    match(t.subscription===recurring.subscription && t.type==='invoice' && t.amount===baseAmount &&
      t.currency==='USD' && Number.isSafeInteger(t.amount_paid) && Number(t.amount_paid)>=baseAmount)
    gross=Number(t.amount_paid)
  } else {
    const totals=checkTransaction(o,t,mode)
    match(totals.price===baseAmount)
    gross=totals.gross
  }
  // 管理台展示商品币种的含税价，是否全退按实际扣款币种判断。
  const paid=Number(t.amount_paid), credit=t.refunded_amount
  const state= t.status==='refunded' && credit===paid ? 'succeeded' :
    t.status==='partialRefund' && Number.isSafeInteger(credit) && Number(credit)>0 && Number(credit)<paid ? 'partial' :
    t.status==='paid' && (credit===0 || credit===null) ? 'none' : 'review'
  return { state, gross, account:mode+':'+session, transaction:{ id:txId, paid, currency:string(t.currency) } }
}

async function process(env:ProviderEnv, mutate:Mutate, provider:Channel, id:string, action:RefundAction, period:RefundPeriod):Promise<ReturnType<typeof refundStatus>> {
  const target={orderId:id,settlement:true}
  function guard(s:DomainState,c:Context) {
    ensure(!c.sandbox && c.user?.role==='admin' && c.user.verified && !c.machine,'需要已验证的站点管理员',403)
    const o=s.orders.find(r=>r.id===id)
    ensure(o && o.status!=='pending' && o.checkout?.provider===provider && (domesticChannel(provider)?o.checkout.key:o.checkout.sessionId) &&
      o.reference?.startsWith(provider+':') && (o.currency??'USD')===(domesticChannel(provider)?'CNY':'USD'),'找不到该渠道已入账的订单',409)
    if(action!=='record' && domesticChannel(provider))ensure(o.checkout.paidMerchant===domesticAccount(env,provider),'该订单缺少匹配的原收款商户凭证，请到原商户后台核对，不要重复退款',409)
    return { o, binding:o.checkout, ref:o.reference!.slice(provider.length+1) }
  }
  const start=await mutate((s,c)=>{
    const {o,binding,ref}=guard(s,c)
    return { result:refundStatus(o, c.now), session:(domesticChannel(provider)?binding.key:binding.sessionId!), ref, amount:o.amount, recurring:binding.creemSubscription && binding.sourceOrderId ? {subscription:binding.creemSubscription,source:binding.sourceOrderId}:undefined, rev:binding.refund?.revision??0 }
  },target)
  if(action==='record') return start.result
  const {transaction, ...e}=await check(env,provider,id,start.session,start.ref,start.amount,start.recurring)
  const decision=await mutate((s,c)=>{
    const {o,binding,ref}=guard(s,c), prior=binding.refund
    match(start.session===(domesticChannel(provider)?binding.key:binding.sessionId) && start.ref===ref && start.amount===o.amount &&
      (!prior || (prior.account===e.account && prior.charge===ref && prior.gross===e.gross)))
    if ((prior?.revision??0)!==start.rev) return {result:refundStatus(o, c.now)}
    const key = applyRefund(s, c, o, { ...e, charge: ref, refundId: e.proofId ?? prior?.refundId },
      action, period, () => domesticChannel(provider) ? domesticRefundKey(binding.key) : crypto.randomUUID())
    return { result: refundStatus(o, c.now), key }
  },{...target,refundAudit:action})
  if(!decision.key) return decision.result
  // 请求已持久化。超时、断连等异常无法证明渠道未受理。
  let submission: CreemRefundSubmission | undefined
  try {
    if(domesticChannel(provider))await submitDomestic(env,provider,start.session,start.ref,e.gross,decision.key)
    else if(provider==='paypal'){
      const pp=await paypalClient(env)
      await pp.send('/v2/payments/captures/'+encodeURIComponent(start.ref)+'/refund',
        {amount:{currency_code:'USD',value:(e.gross/100).toFixed(2)}},{'PayPal-Request-Id':decision.key})
    } else if (transaction) submission = await creemApi(env).refund(transaction)
  } catch { /* 等待独立查询。 */ }
  // 先保存回执，即使下一次查单失败也能解释本次提交。并发查单或通知已发现退款时以其为准。
  let result = decision.result
  if (submission) {
    const { state, reply } = submission
    result = await mutate((s,c) => {
      const { o, binding, ref } = guard(s,c), record = binding.refund
      match(binding.sessionId === start.session && ref === start.ref && o.amount === start.amount &&
        record?.request && record.request.key === decision.key && record.request.actor === c.user!.id &&
        record.charge === ref && record.account === e.account && record.gross === e.gross)
      if (o.status === 'paid' && record.state === 'unknown' && !record.observedRefund) {
        record.state = state
        record.reply = reply
        record.revision++
      }
      return refundStatus(o, c.now)
    }, { ...target, refundAudit: 'record' })
    if (result.local === 'refunded') return result
  }
  try { return await process(env,mutate,provider,id,'check',period) } catch { return result }
}
export function merchantRefund(env:ProviderEnv,mutate:Mutate,provider:Channel,input:Record<string,unknown>) {
  const { orderId, action, period } = refundInput(input)
  return process(env, mutate, provider, orderId, action, period)
}

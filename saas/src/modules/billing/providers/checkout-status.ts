import { product } from '../../../product.ts'
import { checkTransaction, checkoutProduct } from './creem-amounts.ts'
import { aliRequest, cents, wxRequest } from './domestic-client.ts'
import { domesticAccount, domesticChannel, type DomesticChannel } from './domestic-refunds.ts'
import { pay, refundBeforeGrant } from '../domain/commerce.ts'
import type { Context, DomainState } from '../../../domain/model.ts'
import type { Order } from '../domain/model.ts'
import { ensure, first, object, string } from '../../../providers/http.ts'
import { stripePost } from './gateway.ts'
import { paypalCents, paypalClient } from './paypal.ts'
import { creemEvent } from './creem-subscriptions.ts'
import { recurringEvent, stripeVersion } from './subscriptions.ts'
import { paymentConfig } from '../config.ts'
import type { Mutate, ProviderEnv } from '../../../providers/types.ts'

function match(ok: unknown): asserts ok { ensure(ok, '渠道记录与原订单不匹配，请联系商户核对', 409) }
async function read(url: string, headers: Record<string, string>) {
  const response = await fetch(url, { headers, method: 'GET', redirect: 'error', signal: AbortSignal.timeout(12000) })
  ensure(response.ok, '未能读到渠道记录，请稍后再查')
  return object(await response.json())
}
function owned(s: DomainState, ctx: Context, id: string) {
  ensure(ctx.user && !ctx.machine && !ctx.sandbox, '请使用本人正式账户', 403)
  const row = s.orders.find(o => o.id === id && o.userId === ctx.user?.id)
  ensure(row, '未找到本人订单', 404)
  return row
}

// 仅从本地结账绑定取查询参数，返回链接和浏览器不能指定渠道、凭证或金额。
async function paidReference(env: ProviderEnv, o: Order, provider: string, session: string, cancel: boolean) {
  const key = encodeURIComponent(session)
  const live = env.PAYMENT_TEST_MODE !== 'true'
  if (provider === 'stripe') {
    const p = await read('https://api.stripe.com/v1/checkout/sessions/' + key + '?expand[]=payment_intent.latest_charge',
      { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Stripe-Version': stripeVersion })
    match(p.id === session && p.livemode === live && p.client_reference_id === o.id && p.mode === 'payment')
    if (p.status === 'expired' && p.payment_status === 'unpaid') return { state: 'expired' as const }
    if (cancel && p.status === 'open' && p.payment_status === 'unpaid') {
      match(p.currency === 'usd' && p.amount_total === o.amount)
      const closed = await stripePost('https://api.stripe.com/v1/checkout/sessions/' + key + '/expire',
        { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Stripe-Version': stripeVersion,
          'Idempotency-Key': 'expire:' + session }, new URLSearchParams())
      match(closed.id === session && closed.livemode === live && closed.client_reference_id === o.id &&
        closed.status === 'expired' && closed.payment_status === 'unpaid')
      return { state: 'expired' as const }
    }
    if (p.status !== 'complete' || p.payment_status !== 'paid') return
    const intent = object(p.payment_intent), charge = object(intent.latest_charge)
    match(p.currency === 'usd' && p.amount_total === o.amount && intent.livemode === live && intent.currency === 'usd' &&
      intent.status === 'succeeded' && intent.amount === o.amount && intent.amount_received === o.amount &&
      charge.payment_intent === intent.id && charge.livemode === live && charge.currency === 'usd' &&
      charge.paid === true && charge.captured === true && charge.amount === o.amount && charge.amount_captured === o.amount)
    if (charge.amount_refunded !== 0 || charge.refunded !== false || charge.disputed !== false) return
    return 'stripe:' + string(intent.id)
  }
  if (provider === 'paypal') {
    const client = await paypalClient(env)
    const p = await client.read('/v2/checkout/orders/' + key)
    match(p.id === session && p.intent === 'CAPTURE' && Array.isArray(p.purchase_units) && p.purchase_units.length === 1)
    const unit = first(p.purchase_units)
    match(unit.custom_id === o.id && paypalCents(unit.amount) === o.amount)
    // 回跳是查询，不代替 webhook 捕获资金。授权或等待中的状态均不发放权益。
    if (p.status === 'VOIDED' && !unit.payments) return { state: 'expired' as const }
    if (p.status !== 'COMPLETED') return
    const captures = object(unit.payments).captures
    match(Array.isArray(captures) && captures.length === 1)
    const cap = first(captures)
    if (cap.status !== 'COMPLETED') return
    const id = string(cap.id)
    const tx = await client.read('/v2/payments/captures/' + encodeURIComponent(id))
    match(tx.id === id && paypalCents(cap.amount) === o.amount && paypalCents(tx.amount) === o.amount)
    if (tx.status !== 'COMPLETED') return
    return 'paypal:' + id
  }
  const base = live ? 'https://api.creem.io/v1/' : 'https://test-api.creem.io/v1/'
  const headers = { 'x-api-key': env.CREEM_API_KEY! }
  const p = await read(base + 'checkouts?checkout_id=' + key, headers)
  match(p.id === session && p.request_id === o.id && p.mode === (live ? 'prod' : 'test'))
  match(!p.subscription && (p.units == null || p.units === 1) &&
    (!p.product || !o.checkout?.creemProduct || checkoutProduct(p.product) === o.checkout.creemProduct))
  if (p.status === 'expired') return {state:'expired' as const}
  if (p.status === 'pending' && (!p.order || object(p.order).status === 'pending')) return {state:'pending' as const}
  if (p.status === 'processing' || (p.status === 'completed' && (!p.order || object(p.order).status !== 'paid')))
    return {state:'processing' as const}
  match(p.status === 'completed')
  const order = object(p.order)
  match((order.type == null || order.type === 'onetime') && !p.discount && !order.discount &&
    (!order.product || !o.checkout?.creemProduct || order.product === o.checkout.creemProduct) && order.currency === 'USD' &&
    order.amount === o.amount && order.amount_paid === order.amount_due && Number.isSafeInteger(order.amount_paid) &&
    Number(order.amount_paid) >= o.amount)
  if (order.status !== 'paid') return
  const id = string(order.transaction)
  const tx = await read(base + 'transactions?transaction_id=' + encodeURIComponent(id), headers)
  const totals = checkTransaction(order, tx, live ? 'prod' : 'test')
  if (tx.status === 'refunded' && tx.refunded_amount === totals.paid)
    return {state:'refunded' as const, reference:'creem:' + id}
  const partial = tx.status === 'partialRefund' && Number.isSafeInteger(tx.refunded_amount) &&
    Number(tx.refunded_amount) > 0 && Number(tx.refunded_amount) < totals.paid
  if (partial || (tx.status === 'paid' && (tx.refunded_amount == null || tx.refunded_amount === 0))) return 'creem:' + id
  return {state:'processing' as const}
}

// 复用经过渠道验证的发票处理器。每一个事务仍重新核对当前会话及已有归属，不接受浏览器的发票 ID。
function settledByOwner(mutate:Mutate, start:Order):Mutate {
  return (fn,target)=> {
    match('orderId' in target && target.orderId===start.id)
    return mutate((s,c)=>{
      const current=owned(s,c,start.id)
      match(current.userId===start.userId && current.checkout?.provider===start.checkout?.provider &&
        current.checkout?.key===start.checkout?.key && current.checkout?.sessionId===start.checkout?.sessionId)
      return fn(s,{...c,user:null})
    },target)
  }
}
async function recurringReturn(env:ProviderEnv, mutate:Mutate, start:Order, provider:string, session:string) {
  const check=settledByOwner(mutate,start)
  if(provider==='stripe'){
    const row=await read('https://api.stripe.com/v1/checkout/sessions/'+encodeURIComponent(session)+'?expand[]=invoice.payment_intent.latest_charge',
      { Authorization:'Bearer '+env.STRIPE_SECRET_KEY,'Stripe-Version':stripeVersion })
    const live=env.PAYMENT_TEST_MODE!=='true'
    match(row.id===session && row.mode==='subscription' && row.livemode===live && row.client_reference_id===start.id)
    if(row.status!=='complete'||row.payment_status!=='paid'||!row.invoice)return {status:'unconfirmed'}
    const inv=object(row.invoice), intent=object(inv.payment_intent), charge=object(intent.latest_charge)
    match(inv.status==='paid' && inv.billing_reason==='subscription_create' && inv.livemode===live &&
      inv.subscription===row.subscription && inv.currency==='usd' && inv.amount_paid===start.amount &&
      intent.livemode===live && intent.status==='succeeded' && intent.amount_received===start.amount && intent.currency==='usd' &&
      charge.paid===true && charge.captured===true && charge.amount_captured===start.amount && charge.currency==='usd' &&
      charge.livemode===live && charge.payment_intent===intent.id)
    if(charge.amount_refunded!==0 || charge.refunded!==false || charge.disputed!==false)return {status:'unconfirmed'}
    await recurringEvent('invoice.paid',{...inv,payment_intent:string(intent.id)},check)
  } else if(provider==='creem'){
    const live=env.PAYMENT_TEST_MODE!=='true', base=live?'https://api.creem.io/v1/':'https://test-api.creem.io/v1/'
    const headers={'x-api-key':env.CREEM_API_KEY!}, c=await read(base+'checkouts?checkout_id='+encodeURIComponent(session),headers)
    match(c.id===session && c.request_id===start.id && c.mode===(live?'prod':'test'))
    if(c.status!=='completed'||!c.subscription||!c.order)return {status:'unconfirmed'}
    const subId=typeof c.subscription==='string'?c.subscription:string(object(c.subscription).id)
    const first=object(c.order), txnId=string(first.transaction)
    const tx=await read(base+'transactions?transaction_id='+encodeURIComponent(txnId),headers)
    match(tx.id===txnId && tx.order===string(first.id) && tx.subscription===subId && tx.mode===c.mode)
    if(tx.status!=='paid'||tx.refunded_amount)return {status:'unconfirmed'}
    const sub=await read(base+'subscriptions?subscription_id='+encodeURIComponent(subId),headers)
    match(sub.id===subId && sub.mode===c.mode && object(sub.metadata).orderId===start.id &&
      object(sub.metadata).tenonBinding===start.checkout?.key &&
      Number.isSafeInteger(tx.period_start) && Number.isSafeInteger(tx.period_end))
    // 仅补本次结账的首期。后续期按各自交易确认，不拿当前会员状态倒推旧账。
    await creemEvent(env,check,'subscription.paid',{...sub,last_transaction_id:txnId,last_transaction:tx,
      current_period_start_date:new Date(Number(tx.period_start)).toISOString(),current_period_end_date:new Date(Number(tx.period_end)).toISOString()})
  } else return {status:'awaiting-notice'}
  return mutate((s,c)=>({status:owned(s,c,start.id).status}),{orderId:start.id})
}

async function domesticReturn(env:ProviderEnv,mutate:Mutate,start:Order,p:DomesticChannel){
  const binding=start.checkout!,account=domesticAccount(env,p),number=binding.key
  if(!binding.openedMerchant)return {status:'awaiting-notice'}
  match(binding.openedMerchant===account && !binding.automatic && /^[a-f0-9]{32}$/.test(number) && start.currency==='CNY' && start.amount===start.cnyPrice)
  if(p==='alipay'){
    const r=await aliRequest(env,'alipay.trade.query',{out_trade_no:number})
    if(r.code==='40004'&&r.sub_code==='ACQ.TRADE_NOT_EXIST')return {status:'unconfirmed'}
    match(r.code==='10000' && r.out_trade_no===number && cents(string(r.total_amount))===start.amount &&
      (!r.seller_id||r.seller_id===env.ALIPAY_SELLER_ID) && [r.trans_currency,r.settle_currency,r.pay_currency].every(c=>c===undefined || c==='CNY'))
    if(!['TRADE_SUCCESS','TRADE_FINISHED'].includes(String(r.trade_status)))return {status:'unconfirmed'}
    match(/^\d{1,64}$/.test(string(r.trade_no)))
    // 普通 trade.query 不列出商户所有退款号，不能用缺字段推断全额实收仍在账。
    return {status:'paid-awaiting-notice'}
  }
  const {response,reply:r}=await wxRequest(env,'GET','/v3/pay/transactions/out-trade-no/'+number+'?mchid='+encodeURIComponent(env.WECHAT_MCH_ID!))
  if(response.status===404 && r.code==='ORDER_NOT_EXIST')return {status:'unconfirmed'}
  match(response.ok && r.appid===env.WECHAT_APP_ID && r.mchid===env.WECHAT_MCH_ID && r.out_trade_no===number)
  if(r.trade_state!=='SUCCESS')return {status:'unconfirmed'}
  const amount=object(r.amount),tx=string(r.transaction_id),ref='wechat:'+tx
  match(/^\d{1,64}$/.test(tx) && r.trade_type===(binding.mode==='h5'?'MWEB':'NATIVE') && amount.total===start.amount && amount.currency==='CNY')
  if(amount.payer_total!==start.amount || amount.payer_currency&&amount.payer_currency!=='CNY')return {status:'paid-awaiting-notice'}
  return mutate((s,c)=>{
    const current=owned(s,c,start.id),b=current.checkout
    match(current.userId===start.userId && b?.provider===p && b.key===number && b.openedMerchant===account &&
      b.mode===binding.mode && current.currency==='CNY' && current.amount===start.amount && (!current.reference||current.reference===ref))
    if(current.status==='pending'){b.paidMerchant=account;pay(s,current,c.now,ref)}
    return {status:current.status}
  },{orderId:start.id,settlement:true})
}

export async function reconcileCheckout(env: ProviderEnv, mutate: Mutate, id: string, resumeKey?: string, cancel = false) {
  const start = await mutate((s, c) => owned(s, c, id), { orderId: id })
  const binding = start.checkout, p = binding?.provider, session = binding?.sessionId
  if (start.status !== 'pending') return { status: start.status }
  if (cancel) match(p && !binding?.automatic && (session || domesticChannel(p)))
  if (resumeKey) match(p === 'creem' && binding?.key === resumeKey && !binding.automatic && session)
  if(p && domesticChannel(p)){
    ensure(paymentConfig(env).settlementChannels.includes(p),'该渠道暂不可查询',409)
    return domesticReturn(env,mutate,start,p)
  }
  if (!p || !session || !['stripe', 'paypal', 'creem'].includes(p)) return { status: 'awaiting-notice' }
  ensure(paymentConfig(env).settlementChannels.includes(p), '该渠道暂不可查询', 409)
  if (binding?.automatic) return recurringReturn(env,mutate,start,p,session)
  const observed = await paidReference(env, start, p, session, cancel)
  if (!observed) return { status: 'unconfirmed' }
  return mutate((s, c) => {
    const current = owned(s, c, id)
    match(current.checkout?.provider === p && current.checkout?.sessionId === session &&
      current.checkout?.key === binding?.key && !current.checkout?.automatic && (current.currency ?? 'USD') === 'USD' &&
      current.amount === start.amount && current.planId === start.planId)
    if (current.status !== 'pending') return {status:current.status}
    if (typeof observed === 'string') pay(s, current, c.now, observed)
    else if (observed.state === 'refunded') refundBeforeGrant(s, current, observed.reference, c.now)
    else {
      // 只信同一会话的结果。过期由渠道确认后才释放；处理中不得重新打开收银台。
      match(current.checkout.processing === binding?.processing)
      if (observed.state === 'processing') {
        current.checkout.processing = true
        return {status:'processing'}
      }
      if ((cancel || product.lifetime?.id === current.planId) && observed.state === 'expired') {
        current.status = 'canceled'
        delete current.checkout.url
        delete current.checkout.processing
        return {status:'canceled'}
      }
      if (observed.state === 'expired') delete current.checkout
      else {
        delete current.checkout.processing
        // 只有重开收银台且渠道仍明确待付时，才返回当前会话地址。普通查单不输出地址。
        if (resumeKey) return { status:'unconfirmed', url:current.checkout.url }
      }
      return {status:'unconfirmed'}
    }
    return { status: current.status }
  }, { orderId: id, settlement: true })
}

// 买断订单在尚无收银台时可本地关闭。已绑定的订单只在原渠道确认失效后释放，
// 防止新订单支付后仍收到上一笔会话的扣款。不能证明原单失效时仅返回查单结果。
export async function cancelPurchase(env: ProviderEnv, mutate: Mutate, id: string) {
  const closed = await mutate((s,c) => {
    ensure(product.lifetime && c.user && !c.machine, '仅支持本人买断订单', 403)
    const row=s.orders.find(o=>o.id===id && o.userId===c.user?.id && o.planId===product.lifetime!.id)
    ensure(row, '未找到本人订单', 404)
    if (row.status !== 'pending') return {status:row.status}
    if (row.checkout) {
      ensure(!c.sandbox && (row.checkout.sessionId || domesticChannel(row.checkout.provider)) && !row.checkout.automatic,
        '结账结果未知，请先查单',409)
      return null
    }
    row.status='canceled'
    return {status:row.status}
  },{orderId:id})
  return closed ?? reconcileCheckout(env,mutate,id,undefined,true)
}

import { enabled } from "../product.ts"
import test from "node:test"
import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { setup, refundReads } from "./fixtures.ts"

const hmac = (key: string, raw: string) => createHmac("sha256", key).update(raw).digest("hex")

test("Stripe 服务端定价、会话去重、签名时效、金额匹配、退款乱序和重放", { skip: !enabled("billing") }, async t => {
  const { state, mock, orderId, send, open } = setup(t, (url, opts) => {
    if (opts.method === "GET") return refundReads(url, orderId, 900) ?? assert.fail(url)
    assert.equal(url, "https://api.stripe.com/v1/checkout/sessions")
    assert.equal((opts.body as URLSearchParams).get("line_items[0][price_data][unit_amount]"), "900")
    return { id: "cs_1", url: "https://checkout.stripe.com/session" }
  })
  await open("stripe")
  await open("stripe")
  assert.equal(mock.mock.callCount(), 1)
  await assert.rejects(open("creem"))
  const event = (type: string, data: object, key = "stripe-hook", age = 0) => {
    const raw = { type, livemode: false, data: { object: { currency: "usd", payment_intent: "pi_1", ...data } } }
    const time = Math.floor(Date.now() / 1000) - age
    const sign = hmac(key, time + "." + JSON.stringify(raw))
    return send("payments/stripe/webhook", raw, { "stripe-signature": "t=" + time + ",v1=" + sign })
  }
  const paid = { id: "cs_1", mode: "payment", payment_status: "paid", client_reference_id: orderId, amount_total: 900 }
  const name = "checkout.session.completed"
  const undo = () => event("charge.refunded", { refunded: true, amount_refunded: 900, amount: 900 })
  await assert.rejects(event(name, paid, "forged"))
  await assert.rejects(event(name, paid, undefined, 1000))
  await assert.rejects(event(name, { ...paid, amount_total: 1 }))
  await assert.rejects(event(name, { ...paid, id: "other" }))
  await assert.rejects(undo())
  assert.equal(state().balance, 30)
  await event(name, paid)
  await event(name, paid)
  assert.equal(state().balance, 130)
  await undo()
  await undo()
  await event(name, paid)
  assert.equal(state().balance, 30)
})

test("Creem 使用商户产品、含税支付回调及全额退款", { skip: !enabled("billing") }, async t => {
  const { open, send, orderId, state } = setup(t, (url, opts) => {
    assert.equal(url, "https://test-api.creem.io/v1/checkouts")
    assert.equal(JSON.parse(String(opts.body)).product_id, "prod_1")
    return { id: "ch", checkout_url: "https://test.creem.io/pay" }
  })
  await open("creem")
  const notice = (body: object) => send("payments/creem/webhook", body, { "creem-signature": hmac("creem-hook", JSON.stringify(body)) })
  await notice({ eventType: "checkout.completed", object: { id: "ch", mode:"test", status:"completed", request_id: orderId, order: {
    amount: 900, amount_paid: 990, amount_due: 990, currency: "USD", status: "paid", transaction: "tx",
  } } })
  assert.equal(state().balance, 130)
  await notice({ eventType: "refund.created", object: { status: "succeeded", transaction: {
    id: "tx", mode:"test", currency: "USD", amount: 900, amount_paid: 990, refunded_amount: 990, status: "refunded",
  } } })
  assert.equal(state().balance, 30)
})

test("PayPal 先验证通知再捕获，重试不重复扣款", { skip: !enabled("billing") }, async t => {
  let verified = false, count = 0
  const unit = { amount: { value: "9.00", currency_code: "USD" } }
  const { open, send, orderId, state } = setup(t, (url, opts) => {
    if (url.endsWith("oauth2/token")) return { access_token: "token" }
    if (url.endsWith("/verify-webhook-signature")) return { verification_status: verified ? "SUCCESS" : "FAILURE" }
    if (url.endsWith("/orders")) return { id: "pp", links: [{ rel: "payer-action", href: "https://paypal.com/checkout" }] }
    assert.equal(url, "https://api-m.sandbox.paypal.com/v2/checkout/orders/pp/capture")
    assert.equal(new Headers(opts.headers).get("PayPal-Request-Id"), "capture-pp")
    count++
    return { id: "pp", purchase_units: [{ payments: { captures: [{ ...unit, status: "COMPLETED", id: "cap" }] } }] }
  })
  await open("paypal")
  const hook = () => send("payments/paypal/webhook", { event_type: "CHECKOUT.ORDER.APPROVED", resource: {
    id: "pp", status: "APPROVED", purchase_units: [{ ...unit, custom_id: orderId }],
  } }, Object.fromEntries(["auth-algo", "cert-url", "transmission-id", "transmission-sig", "transmission-time"].map(h => ["paypal-" + h, "x"])))
  await assert.rejects(hook())
  assert.equal(count, 0)
  verified = true
  await hook()
  await hook()
  assert.equal(count, 1)
  assert.equal(state().balance, 130)
})

test("Stripe 订阅首付与续费乱序、同一周期重复发票、取消和退款", { skip: !enabled("billing") }, async t => {
  let binding = "", cancellations = 0
  const { ctx, open, send, orderId, run, state } = setup(t, (url, opts) => {
    if (opts.method === "GET") return refundReads(url, orderId, 1900, binding) ?? assert.fail(url)
    const body = opts.body as URLSearchParams
    if (url.endsWith("/sessions")) {
      assert.equal(body.get("mode"), "subscription")
      assert.equal(body.get("line_items[0][price_data][recurring][interval]"), "month")
      binding = body.get("subscription_data[metadata][tenonBinding]")!
      return { id: "cs", url: "https://checkout.stripe.com/start" }
    }
    assert.ok(url.endsWith("/subscriptions/sub_x"))
    assert.equal(body.get("cancel_at_period_end"), "true")
    cancellations++
    return { id: "sub_x", cancel_at_period_end: true }
  }, true)
  await open("stripe")
  const event = (type: string, data: object) => {
    const raw = { type, livemode: false, data: { object: data } }
    const time = Math.floor(Date.now() / 1000)
    const sign = hmac("stripe-hook", time + "." + JSON.stringify(raw))
    return send("payments/stripe/webhook", raw, { "stripe-signature": "t=" + time + ",v1=" + sign })
  }
  const now = Math.floor(ctx.now / 1000)
  const span = 31 * 86400
  const invoice = (i: number, id = String(i)) => event("invoice.paid", {
    id: "in_" + id, payment_intent: "pi_" + id, subscription: "sub_x", status: "paid",
    billing_reason: i === 0 ? "subscription_create" : "subscription_cycle",
    currency: "usd", amount_paid: 1900, amount_due: 1900,
    subscription_details: { metadata: { orderId, tenonBinding: binding } },
    lines: { data: [{ quantity: 1, period: { start: now + i * span, end: now + (i + 1) * span },
      price: { unit_amount: 1900, recurring: { interval_count: 1, interval: "month" } } }] },
  })
  ctx.now += span * 1000
  await assert.rejects(invoice(1))
  await invoice(0)
  await event("customer.subscription.updated", {id:"sub_x", current_period_start:now+span, current_period_end:now+2*span, cancel_at_period_end:false, metadata:{tenonBinding:binding}})
  assert.equal(state().orders.length, 1)
  assert.equal(state().subscription?.expiresAt, (now + span) * 1000)
  await invoice(1)
  await invoice(0)
  await invoice(1)
  await assert.rejects(invoice(1, "other"))
  assert.equal(state().balance, 300)
  assert.equal(state().orders.length, 2)
  assert.equal(state().subscription?.expiresAt, (now + 2 * span) * 1000)
  assert.throws(() => run("billing.cancel", {}))
  assert.throws(() => run("billing.renew", {}))
  await send("payments/stripe/cancel", {})
  await send("payments/stripe/cancel", {})
  assert.equal(cancellations, 1)
  await event("customer.subscription.updated", { id: "sub_x", cancel_at_period_end: false })
  assert.equal(state().subscription?.status, "canceled")
  assert.ok(!JSON.stringify(state()).includes(binding))
  assert.ok(!JSON.stringify(state()).includes("checkout.stripe.com"))
  await event("charge.refunded", { refunded: true, amount_refunded: 1900, amount: 1900, currency: "usd", payment_intent: "pi_1" })
  await invoice(1)
  assert.equal(state().balance, 0)
})

test('stripe 回跳仅查询已绑定会话，拒绝金额、完成前和退款后的凭据；重放不增发', { skip: !enabled('billing') }, async t => {
  let mode = 'pending', reads = 0
  const { state, send, orderId, open } = setup(t, (url, opts) => {
    if (opts.method === 'POST') {
      assert.equal((opts.body as URLSearchParams).get('success_url'), 'https://app.invalid/billing?checkout=' + orderId)
      return { id:'cs_x', url:'https://checkout.stripe.com/start' }
    }
    assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions/cs_x?expand[]=payment_intent.latest_charge')
    reads++
    return { id:'cs_x', client_reference_id:orderId, mode:'payment', livemode:false, status:mode==='pending'?'open':'complete',
      payment_status:mode==='pending'?'unpaid':'paid', currency:'usd', amount_total:mode==='bad'?10:900,
      payment_intent: { id:'pi_x', livemode:false, status:'succeeded', currency:'usd', amount:900, amount_received:900,
        latest_charge:{payment_intent:'pi_x',livemode:false, currency:'usd', paid:true,captured:true,amount:900,
          amount_captured:900, refunded:mode==='refunded',amount_refunded:mode==='refunded'?900:0,disputed:false} } }
  })
  await open('stripe')
  const verify=async ()=>(await send('payments/status',{orderId})).json()
  await assert.rejects(send('payments/status',{orderId,paid:true}))
  await assert.rejects(send('payments/status',{orderId:'other-person'}))
  assert.equal(reads,0)
  assert.equal((await verify()).status,'unconfirmed')
  mode='bad'; await assert.rejects(verify())
  mode='refunded'; assert.equal((await verify()).status,'unconfirmed')
  assert.equal(state().balance,30)
  mode='paid'; assert.equal((await verify()).status,'paid')
  assert.equal((await verify()).status,'paid')
  assert.equal(state().balance,130)
  assert.equal(reads,4)
})

test('PayPal 回跳不会捕获，仅核对绑定的订单和完整 Capture', { skip: !enabled('billing') }, async t => {
  let completed=false
  const { state, open, send, orderId }=setup(t,(url,opts)=>{
    if (url.endsWith('/token')) return {access_token:'t'}
    if (url.endsWith('/orders') && opts.method==='POST') return {id:'pp',links:[{rel:'payer-action',href:'https://paypal.com/start'}]}
    const amount={currency_code:'USD',value:'9.00'}
    if (url.endsWith('/orders/pp')) return {id:'pp', intent:'CAPTURE',status:completed?'COMPLETED':'APPROVED',
      purchase_units:[{custom_id:orderId,amount,payments:{captures:[{id:'CAPTURE',status:'COMPLETED', amount}]}}]}
    assert.ok(url.endsWith('/captures/CAPTURE'))
    return {id:'CAPTURE',status:'COMPLETED',amount}
  })
  await open('paypal')
  assert.equal((await (await send('payments/status',{orderId})).json()).status,'unconfirmed')
  completed=true
  assert.equal((await (await send('payments/status',{orderId})).json()).status,'paid')
  assert.equal(state().balance,130)
})

test('Creem 主动查单已全退，迟到的付款事件不得再发货', { skip: !enabled('billing') }, async t=>{
  const order = {id:'ord_x',currency:'USD',amount:900,status:'paid',amount_due:990,amount_paid:990,transaction:'tx_x'}
  const {state,orderId,open,send}=setup(t,(url,opts)=>{
    if(opts.method==='POST') return {id:'chk_x',checkout_url:'https://test.creem.io/start'}
    if(url.endsWith('/checkouts?checkout_id=chk_x')) return {id:'chk_x',mode:'test',request_id:orderId,status:'completed',order}
    assert.ok(url.endsWith('/transactions?transaction_id=tx_x'))
    return {id:'tx_x',mode:'test',currency:'USD',order:'ord_x',amount:900,amount_paid:990,status:'refunded',refunded_amount:990}
  })
  await open('creem')
  assert.equal((await (await send('payments/status',{orderId})).json()).status,'refunded')
  const body={eventType:'checkout.completed',object:{id:'chk_x',mode:'test',request_id:orderId,status:'completed',order}}
  await send('payments/creem/webhook',body,{'creem-signature':hmac('creem-hook',JSON.stringify(body))})
  assert.equal(state().balance,30)
  assert.equal(state().orders[0].status,'refunded')
})

test('Creem 漏收付款通知后查到部分退款，只按有效的实付币种金额补发一次', {skip:!enabled('billing')}, async t=>{
  let refunded=3960
  const order={id:'ord',currency:'USD',amount:900,amount_due:990,amount_paid:990,status:'paid',transaction:'txn',
    fx_currency:'PLN',fx_amount:3600,fx_amount_due:3960,fx_amount_paid:3960}
  const {state,orderId,open,send}=setup(t,(url,opts)=>{
    if(opts.method==='POST')return {id:'chk',checkout_url:'https://test.creem.io/start'}
    if(url.endsWith('checkout_id=chk'))return {id:'chk',mode:'test',request_id:orderId,product:'prod_1',status:'completed',order}
    assert.ok(url.endsWith('transaction_id=txn'))
    return {id:'txn',order:'ord',currency:'PLN',mode:'test',amount:3600,amount_paid:3960,status:'partialRefund',refunded_amount:refunded}
  })
  await open('creem')
  const check=async()=>(await (await send('payments/status',{orderId})).json()).status
  assert.equal(await check(),'processing')
  assert.equal(state().balance,30)
  refunded=1500
  assert.equal(await check(),'paid')
  assert.equal(await check(),'paid')
  assert.equal(state().balance,130)
})

test('Creem 处理中不重复下单，恢复待付后可续付，会话过期后允许更换渠道', {skip:!enabled('billing')}, async t=>{
  let status='pending'
  const {state,orderId,open,send,run}=setup(t,(url,opts)=>{
    if(opts.method==='POST')return {id:'chk',checkout_url:'https://test.creem.io/start'}
    assert.ok(url.endsWith('checkout_id=chk'))
    return {id:'chk',mode:'test',request_id:orderId,product:'prod_1',status}
  })
  await open('creem')
  const check=async()=>(await (await send('payments/status',{orderId})).json()).status
  assert.equal(await check(),'unconfirmed')
  status='processing'
  assert.deepEqual(await (await open('creem')).json(),{status:'processing'})
  assert.equal(await check(),'processing')
  assert.equal(state().orders[0].paymentProcessing,true)
  assert.equal(run('billing.checkout',{planId:'spark'}).orderId,orderId)
  await assert.rejects(open('creem'),/处理中/)
  status='pending'
  assert.equal(await check(),'unconfirmed')
  assert.equal((await (await open('creem')).json()).url,'https://test.creem.io/start')
  status='expired'
  assert.deepEqual(await (await open('creem')).json(),{status:'unconfirmed'})
  assert.equal(state().orders[0].paymentProvider,undefined)
  assert.equal(state().balance,30)
})

test('Creem 自动续期核对商品与每期资金；乱序、重复通知和期末取消不重收费', {skip:!enabled('billing')}, async t=>{
  const productId='prod_month', sessionId='chk_sub', subscriptionId='sub_creem'
  const p={id:productId,currency:'USD',status:'active',mode:'test',billing_type:'recurring',billing_period:'every-month',price:1900}
  let metadata:Record<string,string>={}, subscriptionStatus='active', creates=0,cancels=0
  const {send,open,orderId,state,ctx}=setup(t,(url,opts)=>{
    const u=new URL(url)
    assert.equal(u.origin,'https://test-api.creem.io')
    if(u.pathname==='/v1/products/'+productId)return p
    if(u.pathname==='/v1/checkouts'&&opts.method==='POST'){
      creates++;const f=JSON.parse(String(opts.body));assert.equal(f.product_id,productId)
      assert.ok(!('custom_price' in f));assert.equal(f.request_id,orderId);metadata=f.metadata
      return {id:sessionId,checkout_url:'https://test.creem.io/subscription'}
    }
    if(u.pathname==='/v1/checkouts')return {id:sessionId,mode:'test',status:'completed',request_id:orderId,
      product:productId,subscription:subscriptionId,order:{transaction:'tx_initial'}}
    if(u.pathname==='/v1/subscriptions/'+subscriptionId+'/cancel') {
      assert.deepEqual(JSON.parse(String(opts.body)),{mode:'scheduled'});cancels++;subscriptionStatus='scheduled_cancel'
      throw Error('cancel ack lost')
    }
    assert.equal(u.pathname,'/v1/subscriptions');assert.equal(u.searchParams.get('subscription_id'),subscriptionId)
    return {id:subscriptionId,mode:'test',status:subscriptionStatus,metadata}
  },true,{CREEM_RECURRING_PRODUCTS:JSON.stringify({'studio-month':productId})})
  const hook=(type:string,data:object)=>{
    const event={eventType:type,object:data}
    return send('payments/creem/webhook',event,{'creem-signature':hmac('creem-hook',JSON.stringify(event))})
  }
  const prev=ctx.now-60*86400_000, mid=ctx.now-30*86400_000, end=ctx.now+86400_000
  const e=(i:string,start:number,finish:number)=>({id:subscriptionId,mode:'test',metadata,product:p,items:[{product_id:productId,units:1}],
    last_transaction_id:i,current_period_start_date:new Date(start).toISOString(),current_period_end_date:new Date(finish).toISOString(),
    last_transaction:{id:i,mode:'test',type:'invoice',subscription:subscriptionId,status:'paid',currency:'USD',amount:1900,amount_paid:2090,tax_amount:190,
      period_start:start,period_end:finish}})
  p.price=2000;await assert.rejects(open('creem'));assert.equal(creates,0)
  p.price=1900;await open('creem');await open('creem');assert.equal(creates,1)
  await hook('checkout.completed',{id:sessionId,subscription:subscriptionId})
  assert.equal(state().orders.filter(x=>x.status==='paid').length,0)
  await assert.rejects(hook('subscription.paid',e('tx_future',mid,end)))
  await assert.rejects(hook('subscription.paid',{...e('tx_initial',prev,mid),metadata:{...metadata,tenonBinding:'wrong'}}))
  await hook('subscription.paid',e('tx_initial',prev,mid))
  await hook('subscription.paid',e('tx_future',mid,end))
  await hook('subscription.paid',e('tx_future',mid,end))
  assert.equal(state().orders.filter(x=>x.status==='paid').length,2)
  assert.equal(state().subscription?.expiresAt,end)
  assert.equal(state().subscription?.provider,'creem')
  assert.equal(state().subscription?.automatic,true)
  await assert.rejects(hook('subscription.paid',e('tx_duplicate',mid,end)))
  await send('payments/creem/cancel',{});await send('payments/creem/cancel',{});assert.equal(cancels,1)
  assert.equal(state().subscription?.cancelRequested,true);assert.equal(state().subscription?.expiresAt,end)
  subscriptionStatus='active';await hook('subscription.scheduled_cancel',{id:subscriptionId,mode:'test',metadata})
  assert.equal(state().subscription?.cancelRequested,false)
  assert.ok(!JSON.stringify(state().subscription).includes(subscriptionId))
})

test('Stripe 自动订阅回跳只根据已结算首期发票入账，与通知重放共用去重', {skip:!enabled('billing')},async t=>{
  let binding='',refund=false, invoice: Record<string,unknown>={}
  const {open,send,orderId,ctx,state}=setup(t,(url,opts)=>{
    if(opts.method==='POST'){binding=(opts.body as URLSearchParams).get('subscription_data[metadata][tenonBinding]')!;return {id:'cs',url:'https://checkout.stripe.com/start'}}
    assert.ok(url.endsWith('/checkout/sessions/cs?expand[]=invoice.payment_intent.latest_charge'))
    const start=Math.floor(ctx.now/1000)-86400,end=start+86400*30
    invoice={id:'in_1',livemode:false,status:'paid',billing_reason:'subscription_create',currency:'usd',amount_paid:1900,amount_due:1900,
      subscription:'sub_1',subscription_details:{metadata:{orderId,tenonBinding:binding}},
      lines:{data:[{price:{unit_amount:1900,recurring:{interval:'month',interval_count:1}},quantity:1,period:{start,end}}]},
      payment_intent:{id:'pi_sub',livemode:false,status:'succeeded',currency:'usd',amount_received:1900,latest_charge:{
        payment_intent:'pi_sub',livemode:false,currency:'usd',paid:true,captured:true,amount_captured:1900,amount_refunded:refund?1900:0,refunded:refund,disputed:false}}}
    return {id:'cs',mode:'subscription',client_reference_id:orderId,payment_status:'paid',status:'complete',subscription:'sub_1',livemode:false,invoice}
  },true)
  await open('stripe');refund=true
  assert.equal((await(await send('payments/status',{orderId})).json()).status,'unconfirmed')
  refund=false;assert.equal((await(await send('payments/status',{orderId})).json()).status,'paid')
  const event={type:'invoice.paid',livemode:false,data:{object:{...invoice,payment_intent:'pi_sub'}}},sec=Math.floor(Date.now()/1000)
  await send('payments/stripe/webhook',event,{'stripe-signature':'t='+sec+',v1='+hmac('stripe-hook',sec+'.'+JSON.stringify(event))})
  assert.equal(state().orders.filter(x=>x.status==='paid').length,1)
})

test('Creem 创建响应丢失：不重复创建，签名通知恢复绑定后回跳补首期', {skip:!enabled('billing')},async t=>{
  let meta:Record<string,string>={},posts=0
  const product={id:'p',mode:'test',status:'active',billing_type:'recurring',currency:'USD',price:1900,billing_period:'every-month'}
  const {open,send,orderId,state,ctx}=setup(t,(url,opts)=>{
    const path=new URL(url).pathname
    if(path==='/v1/products/p')return product
    if(opts.method==='POST'){meta=JSON.parse(String(opts.body)).metadata;posts++;throw Error('merchant accepted checkout but no response')}
    if(path==='/v1/checkouts') return {mode:'test',id:'chk',status:'completed',request_id:orderId,subscription:'sub',product:'p',order:{id:'ord',transaction:'tx'}}
    if(path==='/v1/transactions')return {id:'tx',mode:'test',order:'ord',subscription:'sub',type:'invoice',status:'paid',amount:1900,currency:'USD',
      amount_paid:1900,period_start:ctx.now-86400000,period_end:ctx.now+86400000*29}
    assert.equal(path,'/v1/subscriptions')
    return {id:'sub',mode:'test',metadata:meta,product,items:[{product_id:'p',units:1}]}
  },true,{CREEM_RECURRING_PRODUCTS:'{"studio-month":"p"}'})
  await assert.rejects(open('creem'));ctx.now+=3600000;await assert.rejects(open('creem'));assert.equal(posts,1)
  assert.equal((await(await send('payments/status',{orderId})).json()).status,'awaiting-notice')
  const e={eventType:'checkout.completed',object:{id:'chk',mode:'test',request_id:orderId,subscription:'sub',metadata:meta}}
  await send('payments/creem/webhook',e,{'creem-signature':hmac('creem-hook',JSON.stringify(e))})
  await assert.rejects(open('creem'));assert.equal(posts,1)
  assert.equal((await(await send('payments/status',{orderId})).json()).status,'paid')
  assert.equal(state().orders.filter(x=>x.status==='paid').length,1)
})

test("Stripe 仅预填已验证的本人邮箱，首次选择的语言与回跳地址在重试时保持一致", {skip: !enabled("billing")}, async t => {
  let previous = ""
  const {send,orderId,ctx}=setup(t, (_url,opts)=>{
    const body=opts.body as URLSearchParams
    assert.equal(body.get("customer_email"), "a@example.org")
    assert.equal(body.get("locale"), "zh")
    assert.match(body.get("success_url")!, /\/zh\/billing\?checkout=/)
    if(!previous){ previous=body.toString(); throw Error("offline") }
    assert.equal(body.toString(),previous)
    return {id:"cs_zh",url:"https://checkout.stripe.com/session"}
  })
  await assert.rejects(send("payments/stripe/session",{orderId,locale:"zh",customer_email:"fake@example.org"}))
  ctx.now+=61000
  await send("payments/stripe/session",{orderId,locale:"en"})
})

test('Creem 本币结账核对原单与交易，拒绝跨环境及缺少金额的退款', {skip:!enabled('billing')}, async t=>{
  const order={id:'ord',currency:'USD',amount:900,amount_due:990,amount_paid:990,status:'paid',transaction:'txn',
    fx_currency:'PLN',fx_amount:3600,fx_amount_due:3960,fx_amount_paid:3960}
  const transaction={id:'txn',order:'ord',currency:'PLN',mode:'test',amount:3600,amount_paid:3960,status:'paid',refunded_amount:0}
  const {open,orderId,state,send}=setup(t,(url,opts)=>{
    if(opts.method==='POST')return {id:'ch',checkout_url:'https://test.creem.io/pay'}
    if(url.includes('/checkouts?'))return {id:'ch',mode:'test',status:'completed',request_id:orderId,order}
    assert.ok(url.endsWith('transaction_id=txn'))
    return transaction
  })
  const notify=(eventType:string,object:object)=>{
    const body={eventType,object}
    return send('payments/creem/webhook',body,{'creem-signature':hmac('creem-hook',JSON.stringify(body))})
  }
  await open('creem')
  await assert.rejects(notify('checkout.completed',{id:'ch',mode:'prod',status:'completed',request_id:orderId,order}))
  assert.equal(state().balance,30)
  await send('payments/status',{orderId})
  assert.equal(state().balance,130)
  const refund=(patch:object)=>notify('refund.created',{status:'succeeded',refund_currency:'PLN',order,
    transaction:{...transaction,status:'refunded',refunded_amount:3960,...patch}})
  await assert.rejects(refund({mode:'prod'}))
  await assert.rejects(refund({amount_paid:null,refunded_amount:null}))
  await assert.rejects(refund({order:'different'}))
  await refund({refunded_amount:990})
  assert.equal(state().balance,130)
  await refund({})
  assert.equal(state().balance,30)
})

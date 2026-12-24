import { product as siteProduct } from '../product.ts'
import { reconcileCheckout } from './checkout-status.ts'
import { checkTransaction, fullRefund, orderTotals, checkoutProduct } from './creem-amounts.ts'
import { creemOneTime, creemRecurring } from "./types.ts"
import { creemProduct, creemEvent } from "./creem-subscriptions.ts"
import { merchantRefundEffects } from "./merchant-refund.ts"
import { confirmProviderRefund, refundBeforeGrant } from "../domain/commerce.ts"
import { reconcileStripeWebhook } from "./stripe-refunds.ts"
import { recurringEvent, stripeVersion } from "./subscriptions.ts"
import { execute } from "../domain/index.ts"
import type { Order } from "../domain/model.ts"
import { ensure, https, object, post, string, verify } from "./http.ts"
import { paypalCheckout, paypalWebhook } from "./paypal.ts"
import type { Mutate, ProviderEnv } from "./types.ts"

export type Receipt =
  | { type: "paid"; sessionId: string; reference: string; orderId: string; amount: number; product?: string }
  | { type: "refund"; reference: string; amount: number; binding?: { orderId:string; sessionId:string; product:string } }
  | null

async function stripe(env: ProviderEnv, row: Order, back: string) {
  const body = new URLSearchParams({
    mode: "payment", client_reference_id: row.id, success_url: back, cancel_url: back,
    "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(row.amount),
    "line_items[0][price_data][product_data][name]": "TenonBox " + row.planId,
    "payment_intent_data[metadata][orderId]": row.id,
  })
  if (row.checkout?.stripeLocale) body.set("locale", row.checkout.stripeLocale)
  if (row.checkout?.stripeEmail) body.set("customer_email", row.checkout.stripeEmail)
  if (row.checkout!.automatic) {
    body.set("mode", "subscription")
    body.delete("payment_intent_data[metadata][orderId]")
    body.set("line_items[0][price_data][recurring][interval]", row.interval)
    body.set("subscription_data[metadata][tenonBinding]", row.checkout!.key)
    body.set("subscription_data[metadata][orderId]", row.id)
  }
  return post("https://api.stripe.com/v1/checkout/sessions",
    { Authorization: "Bearer " + env.STRIPE_SECRET_KEY, "Idempotency-Key": row.checkout!.key, "Stripe-Version": stripeVersion }, body)
}

async function creem(env: ProviderEnv, row: Order, back: string, email?: string) {
  const recurring = row.checkout?.automatic
  const product = row.checkout?.creemProduct ?? creemOneTime(env)[row.planId]
  ensure(typeof product === "string" && product, "未配置该套餐的商品编号", 400)
  const host = env.PAYMENT_TEST_MODE === "true" ? "test-api" : "api"
  const session = await post("https://" + host + ".creem.io/v1/checkouts", { "x-api-key": env.CREEM_API_KEY! },
    { request_id: row.id, product_id: product, ...(recurring ? {metadata:{orderId:row.id,tenonBinding:row.checkout!.key}} : {custom_price:row.amount}), units: 1, success_url: back,
      ...(email && !recurring && {customer:{email}}) })
  const item = session.product ?? session.product_id
  ensure((!item || checkoutProduct(item) === product) &&
    (session.mode === undefined || session.mode === (env.PAYMENT_TEST_MODE === "true" ? "test" : "prod")) &&
    (session.request_id === undefined || session.request_id === row.id) &&
    (session.custom_price === undefined || session.custom_price === row.amount), "Creem 收银台与原订单不符", 409)
  const url = https(session.checkout_url)
  ensure((url.hostname === 'creem.io' || url.hostname.endsWith('.creem.io')) && (!session.status || session.status==='pending'),
    'Creem 收银台与原订单不符',409)
  return { id: session.id, url: url.href }
}

export async function checkout(provider: string, env: ProviderEnv, mutate: Mutate, orderId: unknown, locale?: unknown) {
  const site = https(env.APP_URL).origin
  // 收款前读商户商品价格，避免定价不同却让买家先扣款。数据库事务内不调用服务商。
  let product: string | undefined, expectedPlan: string | undefined, expectedAmount: number | undefined
  if (provider === 'creem') {
    const info = await mutate((s, ctx) => {
      const o=s.orders.find(o=>o.id===orderId && o.userId===ctx.user?.id)
      ensure(o, '订单不存在', 404)
      return {plan:o.planId, interval:o.interval, amount:o.amount, existing:!!o.checkout, manual:!!o.subscriptionId || !!o.promotion}
    },{orderId})
    product = !info.existing && !info.manual && info.interval!=='once' ? creemRecurring(env)[info.plan] : undefined
    if(!info.existing) ensure(product || creemOneTime(env)[info.plan], '此商品未配置相应的 Creem 一次性或自动订阅收款渠道', 409)
    if(product) { await creemProduct(env,product,info.amount,info.interval); expectedPlan=info.plan; expectedAmount=info.amount }
  }
  const row = await mutate((s, ctx) => {
    const row = s.orders.find(o => o.id === orderId && o.userId === ctx.user?.id)
    ensure(row, "订单不存在", 404)
    ensure(row.status === "pending", "订单已结束", 409)
    if (row.checkout) {
      ensure(!row.checkout.processing, "付款正在处理中，请先查单", 409)
      ensure(row.checkout.provider === provider, "订单已绑定其他渠道", 409)
      ensure(provider!=='creem' || !row.checkout.automatic || row.checkout.url,
        '订阅结账结果未知，请先核对商户记录，勿重复创建',409)
      if (!row.checkout.url) ensure(ctx.now - row.checkout.startedAt > 60_000, "结账请求正在处理", 409)
    }
    ensure(!product || (row.planId === expectedPlan && row.amount === expectedAmount),'订单报价已变化',409)
    const automatic = (provider === "stripe" && env.STRIPE_AUTO_RENEW === "true" || provider === "creem" && !!product) &&
      row.interval !== "once" && !row.subscriptionId && !row.promotion
    // 固定首次请求参数，重试时沿用相同的 Stripe 幂等键、回跳语言和已验证邮箱。
    row.checkout ??= { provider, startedAt: ctx.now, automatic, key: crypto.randomUUID(), ...(provider === "creem" && {creemProduct:product ?? creemOneTime(env)[row.planId]}),
      ...(provider === "stripe" && { stripeLocale: locale === "zh" ? "zh" : "en",
        ...(ctx.user?.verified && { stripeEmail: ctx.user.email }) }) }
    if (!row.checkout.url) row.checkout.startedAt = ctx.now
    return { ...row, customerEmail: ctx.user?.verified ? ctx.user.email : undefined }
  }, { orderId })
  if (row.checkout?.url) {
    if (provider === 'creem' && !row.checkout.automatic) return reconcileCheckout(env, mutate, row.id, row.checkout.key)
    return { url: row.checkout.url }
  }
  const app = siteProduct.externalApp
  const billingPath = ((row.checkout?.stripeLocale ?? locale) === "zh" ? "/zh" : "") + "/billing"
  const destination = app && siteProduct.lifetime?.id === row.planId
    ? app.pricing[locale === 'ja' ? 2 : locale === 'zh' ? 0 : 1] ?? billingPath : billingPath
  const back = site + destination + "?checkout=" + encodeURIComponent(row.id)
  const session = provider === "stripe" ? await stripe(env, row, back)
    : provider === "creem" ? await creem(env, row, back, row.customerEmail) : await paypalCheckout(env, row, back)
  const sessionId = string(session.id)
  const url = https(session.url).href
  await mutate((s, ctx) => {
    const current = s.orders.find(o => o.id === row.id && o.userId === ctx.user?.id)
    ensure(current?.status === "pending" && current.checkout?.provider === provider &&
      current.checkout.startedAt === row.checkout!.startedAt, "订单状态已改变", 409)
    Object.assign(current.checkout, { sessionId, url })
    delete current.checkout.stripeEmail
  }, { orderId: row.id })
  return { url }
}

async function stripeNotice(req: Request, raw: string, env: ProviderEnv, mutate: Mutate): Promise<Receipt> {
  const values = (req.headers.get("stripe-signature") ?? "").split(",").map(s => s.trim())
  const time = values.find(v => v.startsWith("t="))?.slice(2)
  ensure(time && /^\d+$/.test(time) && Math.abs(Date.now() / 1000 - Number(time)) <= 300, "回调时间无效", 400)
  let valid = false
  for (const part of values.filter(v => v.startsWith("v1=")).slice(0, 5)) {
    if (await verify(env.STRIPE_WEBHOOK_SECRET!, time + "." + raw, part.slice(3))) valid = true
  }
  ensure(valid, "回调签名无效", 400)
  const event = object(JSON.parse(raw))
  ensure(event.livemode === (env.PAYMENT_TEST_MODE !== "true"), "支付环境不匹配", 400)
  ensure(!event.account && !event.context, "不支持关联商户回调", 400)
  const row = object(object(event.data).object)
  await recurringEvent(event.type, row, mutate)
  if (["charge.refunded", "refund.created", "refund.updated", "charge.refund.updated", "refund.failed"].includes(String(event.type))) {
    // 签名通知用于触发回查；仅凭 charge.refunded 不能排除待处理退款。
    await reconcileStripeWebhook(env, mutate, string(row.payment_intent))
    return null
  }
  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") return null
  if (row.mode === "subscription" || row.payment_status !== "paid") return null
  ensure(row.mode === "payment" && row.currency === "usd" && typeof row.amount_total === "number", "订单参数无效", 400)
  return { type: "paid", reference: string(row.payment_intent), sessionId: string(row.id),
    orderId: string(row.client_reference_id), amount: row.amount_total }
}

async function creemNotice(req: Request, raw: string, env: ProviderEnv, mutate: Mutate): Promise<Receipt> {
  const signature = req.headers.get("creem-signature") ?? ""
  ensure(await verify(env.CREEM_WEBHOOK_SECRET!, raw, signature), "回调签名无效", 400)
  const event = object(JSON.parse(raw))
  const row = object(event.object)
  if (await creemEvent(env, mutate, event.eventType, row)) return null
  if (event.eventType === "checkout.completed" && row.subscription) return null
  const mode = env.PAYMENT_TEST_MODE === "true" ? "test" : "prod"
  if (event.eventType === "refund.created" && row.status === "succeeded") {
    const tx = object(row.transaction)
    if (!fullRefund(row, tx, mode)) return null
    if (row.order && !tx.subscription) {
      const order = object(row.order)
      const { price } = checkTransaction(order, tx, mode)
      const parent = row.checkout ? object(row.checkout) : null
      if (parent && parent.request_id) {
        ensure(parent.mode === mode && !parent.subscription && parent.status === 'completed' &&
          (parent.units == null || parent.units === 1) && order.type === 'onetime' &&
          checkoutProduct(parent.product) === order.product, 'Creem 退款与原会话不符', 409)
        return { type:"refund", reference:string(tx.id), amount:price, binding:{
          orderId:string(parent.request_id), sessionId:string(parent.id), product:string(order.product),
        }}
      }
      return { type: "refund", reference: string(tx.id), amount: price }
    }
    ensure(tx.currency === "USD" && typeof tx.amount === "number" && Number.isSafeInteger(tx.amount) &&
      tx.amount > 0 && Number(tx.amount_paid) >= tx.amount, "退款金额无效", 400)
    return { type: "refund", reference: string(tx.id), amount: tx.amount }
  }
  if (event.eventType !== "checkout.completed") return null
  const order = object(row.order)
  ensure(row.mode === mode && row.status === "completed" && order.status === "paid" &&
    !row.subscription && !row.discount && (row.units === undefined || row.units === 1) &&
    (order.type === undefined || order.type === "onetime"), "订单参数无效", 400)
  const { price } = orderTotals(order, mode)
  const product = row.product ? checkoutProduct(row.product) : undefined
  ensure(!product || !order.product || product === order.product, 'Creem 商品不匹配', 409)
  return { type: "paid", reference: string(order.transaction), sessionId: string(row.id),
    orderId: string(row.request_id), amount: price, product:product ?? (order.product ? string(order.product) : undefined) }
}

export async function webhook(provider: string, req: Request, raw: string, env: ProviderEnv, mutate: Mutate) {
  const receipt = provider === "stripe" ? await stripeNotice(req, raw, env, mutate)
    : provider === "creem" ? await creemNotice(req, raw, env, mutate) : await paypalWebhook(req, raw, env, mutate)
  if (!receipt) return { ok: true }
  const reference = provider + ":" + receipt.reference
  await mutate((s, ctx) => {
    ensure(!ctx.user, "仅允许支付回调", 403)
    if (receipt.type === "refund") {
      const linked = receipt.binding
      const order = s.orders.find(o => linked ? o.id === linked.orderId : o.reference === reference)
      if (linked) {
        ensure(order?.checkout?.provider === 'creem' && !order.checkout.automatic &&
          order.checkout.sessionId === linked.sessionId && (order.currency ?? 'USD') === 'USD' &&
          (!order.checkout.creemProduct || order.checkout.creemProduct === linked.product) &&
          order.amount === receipt.amount && (!order.reference || order.reference === reference),
          'Creem 退款与本站订单不符', 409)
        if (order.status === 'pending' || order.status === 'canceled') return refundBeforeGrant(s,order,reference,ctx.now)
      }
      ensure(order && order.amount === receipt.amount, "退款与原支付不符，请稍后重试", 409)
      if (order.checkout?.refund && order.status === 'paid') {
        ensure(merchantRefundEffects(order), '请先恢复订单原有的权益模块，再核对退款', 409)
        order.checkout.refund.state = 'succeeded'
        order.checkout.refund.checkedAt = ctx.now
        order.checkout.refund.observedRefund = true
        order.checkout.refund.revision++
        confirmProviderRefund(s, order, ctx.now, order.checkout.refund)
      } else execute(s, ctx, "system.refund", { orderId: order.id })
    } else {
      const order = s.orders.find(o => o.id === receipt.orderId)
      ensure(order?.checkout?.provider === provider && !order.checkout.automatic && order.checkout.sessionId === receipt.sessionId &&
        (!receipt.product || !order.checkout.creemProduct || receipt.product === order.checkout.creemProduct),
        "会话与订单不匹配", 409)
      execute(s, ctx, "system.pay", { orderId: order.id, currency: "USD", amount: receipt.amount, reference })
    }
  }, receipt.type === "paid" ? { orderId: receipt.orderId, settlement: true }
    : receipt.binding ? {orderId:receipt.binding.orderId,settlement:true} : {reference})
  return { ok: true }
}

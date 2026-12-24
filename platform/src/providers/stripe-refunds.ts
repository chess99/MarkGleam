import type { DomainState, Context, Order, RefundPeriod, StripeRefundRecord } from "../domain/model.ts"
import { confirmStripeRefund } from "../domain/commerce.ts"
import { enabled } from "../product.ts"
import { ensure, object } from "./http.ts"
import { stripeVersion } from "./subscriptions.ts"
import type { Mutate, ProviderEnv, Target } from "./types.ts"

type Ref = { orderId: string } | { reference: string }
type Evidence = Pick<StripeRefundRecord, "account" | "charge" | "state" | "refundId">
type Action = "record" | "check" | "submit"
const valid = (v: unknown, prefix: string): v is string =>
  typeof v === "string" && v.length <= 200 && v.startsWith(prefix + "_") && /^[A-Za-z0-9_]+$/.test(v)
function matches(ok: unknown): asserts ok { ensure(ok, "Stripe 凭据与本地订单不符；请在商户后台核对，勿重复退款", 409) }

function locate(s: DomainState, ref: Ref) {
  const order = s.orders.find(o => "orderId" in ref ? o.id === ref.orderId : o.reference === ref.reference)
  ensure(order, "找不到匹配的已入账订单", 409)
  matches((order.status === "paid" || order.status === "refunded") && (order.currency ?? "USD") === "USD" &&
    Number.isSafeInteger(order.amount) && order.amount > 0 && order.reference?.startsWith("stripe:") &&
    valid(order.reference.slice(7), "pi") && (order.checkout?.provider === "stripe" || (!order.checkout && order.invoiceId)))
  return order
}
function snapshot(s: DomainState, o: Order) {
  const first = o.invoiceId && s.orders.find(x => x.subscriptionId === o.subscriptionId && x.checkout?.automatic)
  return { id: o.id, amount: o.amount, pi: o.reference!.slice(7), account: o.stripeRefund?.account,
    charge: o.stripeRefund?.charge, revision: o.stripeRefund?.revision ?? 0,
    session: o.checkout?.sessionId, invoice: o.invoiceId, first: first ? first.id : undefined,
    binding: first ? first.checkout?.key : undefined, subscription: s.subscriptions.find(x => x.id === o.subscriptionId)?.stripeId }
}
function effectsAvailable(o: Order) {
  return (!o.commission || enabled("affiliate")) && (o.planId !== "submission" || enabled("showcase"))
}
function output(o: Order) {
  const r = o.stripeRefund
  return { orderId: o.id, local: o.status, amount: o.amount, currency: o.currency ?? "USD",
    state: r?.state ?? "unverified", checkedAt: r?.checkedAt, charge: r?.charge, refundId: r?.refundId,
    submittedAt: r?.request?.at, period: r?.request?.period, recurring: o.interval !== "once",
    effects: r?.effects, effectsAvailable: effectsAvailable(o) }
}
async function stripeApi(env: ProviderEnv, path: string, form?: URLSearchParams, key?: string) {
  const response = await fetch("https://api.stripe.com/v1/" + path, {
    method: form ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(12000),
    headers: { Authorization: "Bearer " + env.STRIPE_SECRET_KEY, "Stripe-Version": stripeVersion,
      ...(form && { "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": key! }) }, body: form,
  })
  ensure(response.ok, "Stripe 查询未完成；请核对商户权限，勿重复退款")
  return object(await response.json())
}

// 一次性订单沿本地保存的 Checkout Session 回查；订阅逐张核对原发票、订阅及首次结账绑定。
async function evidence(env: ProviderEnv, o: ReturnType<typeof snapshot>): Promise<Evidence> {
  const live = env.PAYMENT_TEST_MODE !== "true"
  const account = (await stripeApi(env, "account")).id
  matches(valid(account, "acct") && (!o.account || o.account === account))
  if (o.invoice) {
    matches(valid(o.invoice, "in") && o.first && o.binding && valid(o.subscription, "sub"))
    const inv = await stripeApi(env, "invoices/" + o.invoice)
    const meta = object(object(inv.subscription_details).metadata)
    matches(inv.id === o.invoice && inv.livemode === live && inv.subscription === o.subscription && inv.status === "paid" &&
      inv.payment_intent === o.pi && inv.amount_paid === o.amount && inv.currency === "usd" &&
      meta.orderId === o.first && meta.tenonBinding === o.binding)
  } else {
    matches(valid(o.session, "cs"))
    const session = await stripeApi(env, "checkout/sessions/" + o.session)
    matches(session.id === o.session && session.mode === "payment" && session.livemode === live &&
      session.payment_status === "paid" && session.client_reference_id === o.id && session.amount_total === o.amount &&
      session.currency === "usd" && session.payment_intent === o.pi)
  }
  const pi = await stripeApi(env, "payment_intents/" + o.pi + "?expand[]=latest_charge")
  const charge = object(pi.latest_charge)
  matches(pi.id === o.pi && pi.livemode === live && pi.status === "succeeded" && pi.currency === "usd" &&
    pi.amount === o.amount && pi.amount_received === o.amount && charge.payment_intent === o.pi && valid(charge.id, "ch") &&
    (!o.charge || o.charge === charge.id) && charge.paid === true && charge.captured === true &&
    charge.livemode === live && charge.currency === "usd" && charge.amount === o.amount && charge.amount_captured === o.amount)
  const list = await stripeApi(env, "refunds?payment_intent=" + o.pi + "&limit=100")
  matches(list.object === "list" && Array.isArray(list.data) && typeof list.has_more === "boolean")
  let settled = 0, pending = 0, failed = 0, review = false
  const ids = new Set<string>()
  for (const item of list.data) {
    const r = object(item)
    matches(valid(r.id, "re") && !ids.has(r.id) && r.payment_intent === o.pi && r.charge === charge.id &&
      r.currency === "usd" && Number.isSafeInteger(r.amount) && Number(r.amount) > 0)
    ids.add(r.id)
    if (r.status === "succeeded") settled += Number(r.amount)
    else if (r.status === "failed" || r.status === "canceled") failed++
    else if (r.status === "pending") pending++
    else review = true // requires_action 或未知状态均需商户核对
  }
  const money = charge.amount_refunded
  matches(Number.isSafeInteger(money) && Number(money) >= 0 && Number(money) <= o.amount && settled <= o.amount)
  const state = list.has_more || review ? "review"
    : settled === o.amount && money === o.amount && charge.refunded === true && !pending ? "succeeded"
    : pending ? "pending" : settled > 0 && settled < o.amount ? "partial"
    : settled || money || charge.refunded !== false ? "review" : failed ? "failed" : "none"
  return { state, charge: charge.id, account, refundId: ids.size === 1 ? [...ids][0] : undefined }
}

async function process(env: ProviderEnv, mutate: Mutate, ref: Ref, action: Action, period: RefundPeriod, webhook: boolean) {
  const target: Target = "orderId" in ref ? { ...ref, settlement: true } : ref
  const guard = (s: DomainState, ctx: Context) => {
    ensure(!ctx.sandbox && (webhook ? ctx.user === null : ctx.user?.role === "admin" && ctx.user.verified && !ctx.machine),
      "需要已验证的站点管理员", 403)
    return locate(s, ref)
  }
  const start = await mutate((s, c) => {
    const o = guard(s, c)
    return { receipt: output(o), snap: snapshot(s, o) }
  }, target)
  if (action === "record") return start.receipt
  const e = await evidence(env, start.snap)
  // 先提交一次性的发起凭据，再离开事务请求 Stripe。即使响应遗失或幂等键过期，也只允许查询。
  const result = await mutate((s, ctx) => {
    const o = guard(s, ctx), prev = o.stripeRefund, snap = snapshot(s, o)
    matches(snap.id === start.snap.id && snap.amount === start.snap.amount && snap.pi === start.snap.pi &&
      (!prev || (prev.account === e.account && prev.charge === e.charge)))
    if (prev && prev.revision !== start.snap.revision) {
      // 若旧读携带更新的全退证据，不应给通知端一个已成功入账的假象；让其重查。
      ensure(!webhook || e.state !== "succeeded" || o.status === "refunded", "核对记录已更新，请重试", 409)
      return { receipt: output(o) }
    }
    const r: StripeRefundRecord = { ...prev, ...e, revision: (prev?.revision ?? 0) + 1, checkedAt: ctx.now,
      observedRefund: !!prev?.observedRefund || e.state !== "none",
      state: e.state === "none" && prev?.observedRefund ? "review" : prev?.request && e.state === "none" ? "unknown" : e.state }
    o.stripeRefund = r
    if (e.state === "succeeded" && o.status === "paid" && effectsAvailable(o)) confirmStripeRefund(s, o, ctx.now)
    if (action === "submit" && !r.request && r.state === "none" && o.status === "paid" && effectsAvailable(o)) {
      r.request = { key: "tenon-full-v1:" + snap.pi, actor: ctx.user!.id, at: ctx.now, period }
      r.state = "unknown"
      return { key: r.request.key, receipt: output(o) }
    }
    return { receipt: output(o) }
  }, { ...target, refundAudit: action })
  if (!result.key) return result.receipt
  const body = new URLSearchParams({ payment_intent: start.snap.pi, amount: String(start.snap.amount),
    "metadata[tenon_order]": start.snap.id })
  try { await stripeApi(env, "refunds", body, result.key) }
  catch { /* 即使请求抛错，渠道也可能已受理。不能将响应异常标为失败。 */ }
  try { return await process(env, mutate, ref, "check", period, webhook) }
  catch { return result.receipt }
}

export function adminStripeRefund(env: ProviderEnv, mutate: Mutate, input: Record<string, unknown>) {
  const { action, orderId, period } = input
  ensure(Object.keys(input).every(k => ["action", "orderId", ...(action === "submit" ? ["period"] : [])].includes(k)) &&
    typeof orderId === "string" && orderId.trim().length > 0 && orderId.length <= 128 &&
    (action === "record" || action === "check" || action === "submit") &&
    (action !== "submit" || period === "keep" || period === "withdraw"), "无效的退款请求", 400)
  return process(env, mutate, { orderId }, action, period === "withdraw" ? "withdraw" : "keep", false)
}
export function reconcileStripeWebhook(env: ProviderEnv, mutate: Mutate, pi: string) {
  matches(valid(pi, "pi"))
  return process(env, mutate, { reference: "stripe:" + pi }, "check", "keep", true)
}

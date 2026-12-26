import type { Order } from '../domain/model.ts'
import { ensure, first, object, post, string } from '../../../providers/http.ts'
import type { Receipt } from "./payments.ts"
import type { Mutate, ProviderEnv } from "../../../providers/types.ts"

export async function paypalClient(env: ProviderEnv) {
  const base = env.PAYMENT_TEST_MODE === "true" ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com"
  const auth = btoa(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET)
  const token = await post(base + "/v1/oauth2/token", { Authorization: "Basic " + auth },
    new URLSearchParams({ grant_type: "client_credentials" }))
  const headers = { Authorization: "Bearer " + string(token.access_token) }
  return {
    send: (path: string, data: unknown, extra = {}) => post(base + path, { ...headers, ...extra }, data),
    async read(path: string) {
      const res = await fetch(base + path, { headers, redirect: "error", signal: AbortSignal.timeout(15000) })
      ensure(res.ok)
      return object(await res.json())
    },
  }
}

export async function paypalCheckout(env: ProviderEnv, row: Order, back: string) {
  const paypal = await paypalClient(env)
  const reply = await paypal.send("/v2/checkout/orders", {
    intent: "CAPTURE",
    purchase_units: [{ custom_id: row.id, amount: { currency_code: "USD", value: (row.amount / 100).toFixed(2) } }],
    payment_source: { paypal: { experience_context: {
      return_url: back, cancel_url: back, user_action: "PAY_NOW", shipping_preference: "NO_SHIPPING",
    } } },
  }, { "PayPal-Request-Id": row.id })
  ensure(Array.isArray(reply.links))
  const link = reply.links.map(v => object(v)).find(l => l.rel === "payer-action" || l.rel === "approve")
  return { id: reply.id, url: link?.href }
}

export function paypalCents(value: unknown) {
  const amount = object(value)
  ensure(amount.currency_code === "USD" && /^\d{1,8}\.\d{2}$/.test(string(amount.value)), "金额格式无效", 400)
  return Number(string(amount.value).replace(".", ""))
}

export async function paypalWebhook(req: Request, raw: string, env: ProviderEnv, mutate: Mutate): Promise<Receipt> {
  const header = (name: string) => {
    const value = req.headers.get("paypal-" + name)
    ensure(value, "回调签名不完整", 400)
    return value
  }
  const event = object(JSON.parse(raw))
  const credentials = {
    auth_algo: header("auth-algo"), cert_url: header("cert-url"), transmission_id: header("transmission-id"),
    transmission_sig: header("transmission-sig"), transmission_time: header("transmission-time"),
    webhook_id: env.PAYPAL_WEBHOOK_ID, webhook_event: event,
  }
  const paypal = await paypalClient(env)
  const verified = await paypal.send("/v1/notifications/verify-webhook-signature", credentials)
  ensure(verified.verification_status === "SUCCESS", "回调签名无效", 400)
  const resource = object(event.resource)
  if (event.event_type === "PAYMENT.CAPTURE.REFUNDED") {
    const capture = string(object(object(resource.supplementary_data).related_ids).capture_id)
    const tx = await paypal.read("/v2/payments/captures/" + encodeURIComponent(capture))
    if (tx.status !== "REFUNDED") return null
    return { type: "refund", amount: paypalCents(tx.amount), reference: capture }
  }
  const approved = event.event_type === "CHECKOUT.ORDER.APPROVED"
  if (!approved && event.event_type !== "PAYMENT.CAPTURE.COMPLETED") return null
  const sessionId = approved ? string(resource.id) : string(object(object(resource.supplementary_data).related_ids).order_id)
  const order = await mutate(s => {
    const order = s.orders.find(o => o.checkout?.provider === "paypal" && o.checkout.sessionId === sessionId)
    ensure(order, "未找到绑定的订单", 409)
    return order
  }, { sessionId })
  if (order.status !== "pending") return null
  let capture = resource
  if (approved) {
    const unit = first(resource.purchase_units)
    ensure(resource.status === "APPROVED" && unit.custom_id === order.id && paypalCents(unit.amount) === order.amount,
      "授权数据与订单不符", 409)
    const result = await paypal.send("/v2/checkout/orders/" + encodeURIComponent(sessionId) + "/capture", {},
      { "PayPal-Request-Id": "capture-" + sessionId, Prefer: "return=representation" })
    ensure(result.id === sessionId)
    capture = first(object(first(result.purchase_units).payments).captures)
  }
  if (capture.status !== "COMPLETED") return null
  return { type: "paid", reference: string(capture.id), amount: paypalCents(capture.amount), sessionId, orderId: order.id }
}

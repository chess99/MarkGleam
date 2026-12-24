import type { TestContext } from "node:test"
import { execute, initial, view, type Context, type User } from "../domain/index.ts"
import { provider, providers, type ProviderEnv } from "./index.ts"

export const env: ProviderEnv = {
  APP_URL: "https://app.invalid", PAYMENT_TEST_MODE: "true",
  STRIPE_SECRET_KEY: "stripe", STRIPE_WEBHOOK_SECRET: "stripe-hook",
  CREEM_API_KEY: "creem", CREEM_WEBHOOK_SECRET: "creem-hook", CREEM_PRODUCTS: '{"spark":"prod_1"}',
  PAYPAL_CLIENT_ID: "merchant", PAYPAL_CLIENT_SECRET: "secret", PAYPAL_WEBHOOK_ID: "hook",
  OPENAI_API_KEY: "my-secret", GEMINI_API_KEY: "my-gemini",
  IMAGE_PUT_URL: "https://store.invalid/write", IMAGE_WRITE_TOKEN: "write", IMAGE_PUBLIC_URL: "https://cdn.invalid/",
}
export const user: User = { id: "a", role: "user", verified: true, createdAt: 0, name: "test", email: "a@example.org" }
type Reply = (url: string, options: RequestInit) => unknown
export function setup(t: TestContext, reply: Reply, recurring = false, extra: ProviderEnv = {}) {
  const settings = { ...env, STRIPE_AUTO_RENEW: String(recurring), ...extra }
  let state = initial()
  const ctx: Context = { now: Date.now(), sandbox: false, user, users: [user], providers: providers(settings) }
  const run = (name: string, args: object) =>
    execute(state, ctx, name, { ...args }) as Record<string, string>
  run("system.signup", {})
  const { orderId } = run("billing.checkout", { planId: recurring ? "studio-month" : "spark" })
  const mock = t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    const result = await reply(String(url), opts)
    return result instanceof Response ? result : Response.json(result)
  })
  t.after(() => mock.mock.restore())
  const send = (path: string, body: unknown, headers = {}) => {
    const req = new Request("https://app.invalid/api/" + path, { method: "POST", headers, body: JSON.stringify(body) })
    return provider(req, settings, async fn => {
      const draft = structuredClone(state)
      const result = fn(draft, { ...ctx, user: path.endsWith("/webhook") ? null : user })
      state = draft
      return result
    })
  }
  const open = (p: string) => send("payments/" + p + "/session", { orderId })
  return { ctx, mock, orderId, send, open, run, state: () => view(state, ctx) }
}

// 合成商户读取样本。未知 URL 必须由调用方拒绝，测试从不访问网络。
export function refundReads(path: string, orderId: string, amount: number, binding?: string) {
  const base = { currency: "usd", livemode: false }
  if (path.endsWith("/account")) return { id: "acct_test" }
  if (path.endsWith("/checkout/sessions/cs_1")) return { ...base, id: "cs_1", mode: "payment", payment_status: "paid",
    client_reference_id: orderId, amount_total: amount, payment_intent: "pi_1" }
  if (path.endsWith("/invoices/in_1")) return { ...base, id: "in_1", status: "paid", amount_paid: amount,
    payment_intent: "pi_1", subscription: "sub_x", subscription_details: { metadata: { orderId, tenonBinding: binding } } }
  if (path.includes("/payment_intents/pi_1?")) return { ...base, id: "pi_1", amount, amount_received: amount, status: "succeeded",
    latest_charge: { ...base, id: "ch_1", paid: true, captured: true, amount_captured: amount, amount, payment_intent: "pi_1",
      refunded: true, amount_refunded: amount } }
  if (path.endsWith("/refunds?payment_intent=pi_1&limit=100")) return { object: "list", has_more: false,
    data: [{ id: "re_1", payment_intent: "pi_1", charge: "ch_1", currency: "usd", amount, status: "succeeded" }] }
}

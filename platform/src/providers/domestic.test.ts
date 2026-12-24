import { enabled } from "../product.ts"
import test from "node:test"
import assert from "node:assert/strict"
import { createCipheriv, generateKeyPairSync, sign, verify } from "node:crypto"
import { execute, initial, view, type Context, type User } from "../domain/index.ts"
import { provider, providers, type ProviderEnv } from "./index.ts"

const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
})
const merchant = pair()
const partner = pair()
const v3 = "12345678901234567890123456789012"
const env: ProviderEnv = {
  APP_URL: "https://checkout.invalid", CNY_PRICES: '{"spark":6001,"studio-month":13900}',
  ALIPAY_APP_ID: "app", ALIPAY_SELLER_ID: "seller", ALIPAY_PRIVATE_KEY: merchant.privateKey,
  ALIPAY_PUBLIC_KEY: partner.publicKey, WECHAT_APP_ID: "wechat", WECHAT_MCH_ID: "12345",
  WECHAT_CERT_SERIAL: "ABCDEF", WECHAT_PRIVATE_KEY: merchant.privateKey, WECHAT_PUBLIC_KEY: partner.publicKey,
  WECHAT_PUBLIC_KEY_ID: "PUB_KEY_ID_SAMPLE", WECHAT_API_V3_KEY: v3,
}
const user: User = { id: "a", email: "a@example.org", name: "a", role: "user", createdAt: 1, verified: true }
const inviter = { ...user, id: "b" }
const signature = (value: string) => sign("sha256", Buffer.from(value), partner.privateKey).toString("base64")

function setup() {
  let state = initial()
  const ctx: Context = { user, now: Date.now(), sandbox: false, users: [user, inviter], providers: providers(env) }
  const run = (name: string, args: object, actor: User | null = user) =>
    execute(state, { ...ctx, user: actor }, name, { ...args }) as Record<string, string>
  const read = (actor: User = user) => view(state, { ...ctx, user: actor })
  run("system.signup", {}, inviter)
  const parent = read(inviter)
  run("system.signup", enabled("affiliate") && "referralCode" in parent ? { ref: parent.referralCode } : {})
  const { orderId } = run("billing.checkout", { planId: "spark" })
  const send = (path: string, body: string, headers: Record<string, string>, actor: User | null) =>
    provider(new Request("https://checkout.invalid/api/payments/" + path, { method: "POST", body, headers }),
      env, async fn => {
        const draft = structuredClone(state)
        const result = fn(draft, { ...ctx, user: actor })
        state = draft
        return result
      }, "::ffff:192.0.2.5")
  const open = async (channel: string, mode = "pc", expectedAmount = 6001, actor = user) => {
    const response = await send(channel + "/session", JSON.stringify({ orderId, mode, expectedAmount }),
      { "content-type": "application/json" }, actor)
    return response.json() as Promise<{ url: string; qr: string }>
  }
  return { read, run, orderId, send, open, ctx }
}

test("人民币价目表不接受字符串、负数、超额或未知套餐，测试开关关闭真实收款", { skip: !enabled("billing") }, () => {
  assert.deepEqual(providers({ ...env, PAYMENT_TEST_MODE: "true" }).payments, [])
  assert.deepEqual(providers({ ...env, CNY_PRICES: '{"spark":"1","studio-month":-1,"x":1,"studio-year":1e20}' }).payments, [])
  assert.deepEqual(providers({ ...env, CNY_PRICES: "invalid" }).payments, [])
})

for (const mode of ["pc", "h5"]) {
  test("支付宝 " + mode + " RSA2 签名、表单校验、退款重放及佣金隔离", { skip: !enabled("billing") }, async () => {
    const { open, send, run, read, orderId, ctx } = setup()
    ctx.providers!.cnyPrices!.spark = 100
    await assert.rejects(open("alipay", mode, 100))
    await assert.rejects(open("alipay", mode, 6001, inviter))
    const { url } = await open("alipay", mode)
    await assert.rejects(open("wechat", mode))
    const params = new URL(url).searchParams
    const proof = params.get("sign")!
    params.delete("sign")
    params.sort()
    const signed = Array.from(params).map(([k, v]) => k + "=" + v).join("&")
    assert.ok(verify("sha256", Buffer.from(signed), merchant.publicKey, Buffer.from(proof, "base64")))
    assert.equal(params.get("method"), mode === "pc" ? "alipay.trade.page.pay" : "alipay.trade.wap.pay")
    const bill = JSON.parse(params.get("biz_content")!)
    assert.equal(bill.total_amount, "60.01")
    assert.equal(read().orders[0].currency, "CNY")
    assert.equal(read().orders[0].paymentMode, mode)
    assert.throws(() => run("system.pay", { currency: "USD", reference: "fraud", orderId, amount: 6001 }, null))
    const notify = (changes = {}, tamper = "") => {
      const data = new URLSearchParams({
        out_trade_no: bill.out_trade_no, trade_no: "2026121601", charset: "utf-8", total_amount: "60.01",
        trade_status: "TRADE_SUCCESS", app_id: "app", seller_id: "seller", notify_type: "trade_status_sync", ...changes,
      })
      data.sort()
      const signed = Array.from(data).map(([k, v]) => k + "=" + v).join("&")
      data.set("sign", signature(signed))
      data.set("sign_type", "RSA2")
      return send("alipay/webhook", data.toString() + tamper,
        { "content-type": "application/x-www-form-urlencoded;charset=utf-8" }, null)
    }
    await assert.rejects(notify({}, "&bad=x"))
    await assert.rejects(notify({}, "&seller_id=seller"))
    await assert.rejects(notify({ seller_id: "other" }))
    await assert.rejects(notify({ total_amount: "60.001" }))
    await assert.rejects(notify({ total_amount: "60" }))
    await assert.rejects(notify({ trans_currency: "USD" }))
    const refund = { trade_status: "TRADE_CLOSED", refund_fee: "60.01" }
    await assert.rejects(notify(refund))
    assert.equal(await (await notify()).text(), "success")
    await notify()
    assert.equal(read().balance, 130)
    if (enabled("affiliate")) assert.partialDeepStrictEqual(read(inviter), { affiliate: { available: 0 } })
    await notify({ ...refund, refund_fee: "20.00" })
    assert.equal(read().balance, 130)
    await notify(refund)
    await notify()
    assert.equal(read().balance, 30)
    assert.equal(read().orders[0].status, "refunded")
  })
}

function wxHeaders(raw: string, age = 0) {
  const stamp = Math.floor(Date.now() / 1000) - age
  return {
    "content-type": "application/json", "Wechatpay-Serial": env.WECHAT_PUBLIC_KEY_ID!,
    "Wechatpay-Timestamp": String(stamp), "Wechatpay-Nonce": "random",
    "Wechatpay-Signature": signature(stamp + "\nrandom\n" + raw + "\n"),
  }
}

for (const mode of ["pc", "h5"]) {
  test("微信 " + mode + " 下单签名、响应签名、回调验签和 AEAD 解密", { skip: !enabled("billing") }, async t => {
    const { open, send, read, ctx, orderId } = setup()
    let number = ""
    let valid = false
    const path = "/v3/pay/transactions/" + (mode === "pc" ? "native" : "h5")
    const mock = t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
      assert.equal(url, "https://api.mch.weixin.qq.com" + path)
      const auth = new Headers(opts.headers).get("authorization")!
      const fields = Object.fromEntries(Array.from(auth.matchAll(/(\w+)="([^"]+)"/g), m => [m[1], m[2]]))
      const msg = ["POST", path, fields.timestamp, fields.nonce_str, opts.body, ""].join("\n")
      assert.ok(verify("sha256", Buffer.from(msg), merchant.publicKey, Buffer.from(fields.signature, "base64")))
      const request = JSON.parse(String(opts.body))
      assert.deepEqual(request.amount, { total: 6001, currency: "CNY" })
      if (mode === "h5") assert.equal(request.scene_info.payer_client_ip, "192.0.2.5")
      number = request.out_trade_no
      const raw = JSON.stringify(mode === "pc" ? { code_url: "weixin://wxpay/bizpayurl/up?pr=NwY5Mz9&groupid=00" } :
        { h5_url: "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=test" })
      return new Response(raw, { headers: wxHeaders(valid ? raw : "tampered") })
    })
    t.after(() => mock.mock.restore())
    await assert.rejects(open("wechat", mode), /签名无效/)
    const first = number
    ctx.now += 31_000
    valid = true
    const payment = await open("wechat", mode)
    assert.equal(number, first)
    if (mode === "pc") assert.match(payment.qr, /^data:image\/svg\+xml;base64,/)
    else assert.equal(new URL(payment.url).searchParams.get("redirect_url"), "https://checkout.invalid/billing?checkout="+orderId)
    await open("wechat", mode)
    assert.equal(mock.mock.callCount(), 2)
    const notify = (changes = {}, refund = false, badKey = false, age = 0, invalid = false) => {
      const payload = {
        mchid: "12345", transaction_id: "123456", out_trade_no: number,
        ...(refund ? { refund_status: "SUCCESS", refund_id: "refund1", amount: { total: 6001, refund: 6001 } } :
          { appid: "wechat", trade_state: "SUCCESS", trade_type: mode === "pc" ? "NATIVE" : "MWEB",
            amount: { currency: "CNY", total: 6001 } }),
        ...changes,
      }
      const nonce = crypto.randomUUID().slice(0, 12)
      const cipher = createCipheriv("aes-256-gcm", badKey ? "0".repeat(32) : v3, nonce)
      const aad = refund ? "refund" : "transaction"
      cipher.setAAD(Buffer.from(aad))
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final(), cipher.getAuthTag()])
      const raw = JSON.stringify({ event_type: refund ? "REFUND.SUCCESS" : "TRANSACTION.SUCCESS",
        resource_type: "encrypt-resource", resource: { original_type: aad, nonce, algorithm: "AEAD_AES_256_GCM",
          associated_data: aad, ciphertext: encrypted.toString("base64") } })
      return send("wechat/webhook", raw, wxHeaders(invalid ? raw + " " : raw, age), null)
    }
    await assert.rejects(notify({}, false, true))
    await assert.rejects(notify({}, false, false, 0, true))
    await assert.rejects(notify({}, false, false, 600))
    await assert.rejects(notify({ amount: { currency: "USD", total: 6001 } }))
    await assert.rejects(notify({ appid: "other" }))
    await assert.rejects(notify({ mchid: "other" }))
    await assert.rejects(notify({ trade_state: "CLOSED" }))
    await assert.rejects(notify({ out_trade_no: "f".repeat(32) }))
    assert.equal((await notify()).status, 204)
    await notify()
    assert.equal(read().balance, 130)
    await assert.rejects(notify({ transaction_id: "other" }, true))
    await notify({}, true)
    assert.equal(read().balance, 30)
  })
}

test("微信未签名的网关失败保留 HTTP 状态，不输出商户响应或个人信息", {skip:!enabled("billing")}, async t => {
  const {open} = setup()
  const logs: string[] = []
  t.mock.method(console, "error", (line: string) => logs.push(line))
  t.mock.method(globalThis, "fetch", async () => new Response("sensitive merchant reply", {status:503}))
  await assert.rejects(open("wechat"), /渠道请求失败/)
  const log = JSON.parse(logs[0])
  assert.equal(log.provider, "wechat")
  assert.equal(log.upstreamStatus, 503)
  assert.equal(log.reason, "gateway")
  assert.doesNotMatch(logs[0], /sensitive|example.org|PRIVATE KEY/)
})

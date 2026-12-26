import { product } from '../../../product.ts'
import { confirmProviderRefund } from "../domain/commerce.ts"
import { domesticAccount } from "./domestic-refunds.ts"
import { merchantRefundEffects } from "./refund.ts"
import { sign, verify, nonce, bytes, unbase64, canonical, cents, wxVerify, wxRequest } from "./domestic-client.ts"
import { execute } from "../../../domain/index.ts"
import { ensure, https, object, string } from '../../../providers/http.ts'
import { checkoutReturn } from './gateway.ts'
import { paymentQR } from "./qr.ts"
import type { Mutate, ProviderEnv } from "../../../providers/types.ts"

type Channel = "alipay" | "wechat"
type Notice = { number: string; trade: string; total: number; refund: boolean; partial?: boolean; mode?: "pc" | "h5" }
type Bill = { number: string; total: number; subject: string; mode: "pc" | "h5"; origin: string; returnUrl:string }
async function alipay(env: ProviderEnv, bill: Bill) {
  const wap = bill.mode === "h5"
  const params = {
    app_id: env.ALIPAY_APP_ID!, sign_type: "RSA2", format: "JSON", charset: "utf-8", version: "1.0",
    method: wap ? "alipay.trade.wap.pay" : "alipay.trade.page.pay",
    timestamp: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 19).replace("T", " "),
    notify_url: bill.origin + "/api/payments/alipay/webhook", return_url: bill.returnUrl,
    biz_content: JSON.stringify({
      out_trade_no: bill.number, total_amount: (bill.total / 100).toFixed(2), subject: bill.subject,
      product_code: wap ? "QUICK_WAP_WAY" : "FAST_INSTANT_TRADE_PAY",
    }),
  }
  const signature = await sign(env.ALIPAY_PRIVATE_KEY!, canonical(params))
  return "https://openapi.alipay.com/gateway.do?" + new URLSearchParams({ ...params, sign: signature })
}

async function aliNotice(env: ProviderEnv, raw: string): Promise<Notice | null> {
  const form = new URLSearchParams(raw)
  const fields: Record<string, string> = Object.create(null)
  for (const [key, value] of form) {
    ensure(/^[a-zA-Z0-9_]+$/.test(key) && !Object.hasOwn(fields, key), "回调参数格式错误", 400)
    fields[key] = value
  }
  const { sign, sign_type, ...params } = fields
  ensure(sign && sign_type === "RSA2" && params.charset?.toLowerCase() === "utf-8", "回调签名参数无效", 400)
  await verify(env.ALIPAY_PUBLIC_KEY!, sign, canonical(params))
  ensure(params.app_id === env.ALIPAY_APP_ID && params.seller_id === env.ALIPAY_SELLER_ID &&
    params.notify_type === "trade_status_sync", "应用、商家或通知类型不符", 400)
  for (const name of ["currency", "trans_currency", "settle_currency"]) {
    ensure(!params[name] || params[name] === "CNY", "支付币种不符", 400)
  }
  const total = cents(params.total_amount)
  const refund = params.trade_status === "TRADE_CLOSED"
  if (refund && !params.refund_fee) return null
  const refundAmount=params.refund_fee ? cents(params.refund_fee) : 0
  ensure(refundAmount<=total,"退款金额异常",409)
  if(refundAmount>0 && refundAmount===total && !refund)return null
  if (!refund && !["TRADE_SUCCESS", "TRADE_FINISHED"].includes(params.trade_status)) return null
  ensure(/^\d{1,64}$/.test(params.trade_no), "交易标识无效", 400)
  return { number: params.out_trade_no, trade: params.trade_no, total, refund:refund && refundAmount===total, partial:refundAmount>0 && refundAmount<total }
}

async function wechat(env: ProviderEnv, bill: Bill, ip: string) {
  const h5 = bill.mode === "h5"
  const path = "/v3/pay/transactions/" + (h5 ? "h5" : "native")
  const data = JSON.stringify({
    appid: env.WECHAT_APP_ID, mchid: env.WECHAT_MCH_ID, description: bill.subject, out_trade_no: bill.number,
    notify_url: bill.origin + "/api/payments/wechat/webhook", amount: { total: bill.total, currency: "CNY" },
    ...(h5 && { scene_info: { payer_client_ip: ip.replace(/^::ffff:/i, ""), h5_info: { type: "Wap" } } }),
  })
  const { response, reply } = await wxRequest(env, "POST", path, data)
  ensure(response.ok, "微信支付下单失败，请核对商户设置")
  if (h5) {
    const url = https(reply.h5_url)
    ensure(url.hostname === "wx.tenpay.com" || url.hostname === "wxpay.weixin.qq.com")
    url.searchParams.set("redirect_url", bill.returnUrl)
    return url.href
  }
  const code = string(reply.code_url)
  const target = new URL(code)
  ensure(/^[\x21-\x7e]{1,2048}$/.test(code) && !target.username && !target.password && !target.hash && target.protocol === "weixin:" && target.host === "wxpay" &&
    ["/bizpayurl", "/bizpayurl/up"].includes(target.pathname) && target.searchParams.has("pr"))
  return code
}

async function wxNotice(env: ProviderEnv, headers: Headers, raw: string): Promise<Notice | null> {
  await wxVerify(env, headers, raw)
  const event = object(JSON.parse(raw))
  const refund = event.event_type === "REFUND.SUCCESS"
  if (!refund && event.event_type !== "TRANSACTION.SUCCESS") return null
  const resource = object(event.resource)
  ensure(event.resource_type === "encrypt-resource" && resource.algorithm === "AEAD_AES_256_GCM" &&
    resource.original_type === (refund ? "refund" : "transaction"), "微信回调类型无效", 400)
  const key = await crypto.subtle.importKey("raw", bytes(env.WECHAT_API_V3_KEY!), "AES-GCM", false, ["decrypt"])
  const plain = await crypto.subtle.decrypt({
    name: "AES-GCM", iv: bytes(string(resource.nonce)), additionalData: bytes(typeof resource.associated_data === "string" ? resource.associated_data : ""),
  }, key, unbase64(string(resource.ciphertext))).catch(() => null)
  ensure(plain, "微信回调解密失败", 400)
  const payload = object(JSON.parse(new TextDecoder().decode(plain)))
  const amount = object(payload.amount)
  ensure(payload.mchid === env.WECHAT_MCH_ID && Number.isSafeInteger(amount.total) &&
    (amount.currency === "CNY" || refund && amount.currency === undefined), "商户、金额或币种不符", 400)
  if (refund) {
    ensure(payload.refund_status === "SUCCESS" && payload.refund_id, "退款通知无效", 400)
    ensure(Number.isSafeInteger(amount.refund) && Number(amount.refund)>0 && Number(amount.refund)<=Number(amount.total),"退款金额异常",409)
  } else {
    ensure(payload.appid === env.WECHAT_APP_ID && payload.trade_state === "SUCCESS" &&
      (payload.trade_type === "MWEB" || payload.trade_type === "NATIVE"), "交易状态不符", 400)
  }
  return { number: string(payload.out_trade_no), trade: string(payload.transaction_id), total: amount.total as number,
    refund:refund && amount.refund===amount.total, partial:refund && Number(amount.refund)<Number(amount.total), mode: refund ? undefined : payload.trade_type === "MWEB" ? "h5" : "pc" }
}

async function session(channel: Channel, env: ProviderEnv, mutate: Mutate, input: Record<string, unknown>, ip: string) {
  const origin = https(env.APP_URL).origin, account=domesticAccount(env,channel)
  const mode = input.mode
  ensure(mode === "pc" || mode === "h5", "请选择网站支付类型", 400)
  if (channel === "wechat" && mode === "h5") {
    const address = ip.includes(":") ? "[" + ip + "]" : ip
    ensure(/^[a-f0-9.:]+$/i.test(ip) && URL.canParse("https://" + address), "缺少客户端 IP 地址", 400)
  }
  const row = await mutate((s, ctx) => {
    const row = s.orders.find(o => o.id === input.orderId && o.userId === ctx.user?.id)
    ensure(row, "订单不存在", 404)
    ensure(row.status === "pending", "订单已结束", 409)
    ensure(row.cnyPrice && row.cnyPrice === input.expectedAmount, "请刷新后确认人民币价格", 409)
    if (row.checkout) {
      ensure(row.checkout.provider === channel && row.checkout.mode === mode, "订单已绑定其他支付方式", 409)
      ensure(!row.checkout.openedMerchant || row.checkout.openedMerchant===account,"收款商户已变更，请先核对原单",409)
      if (row.checkout.url && ctx.now < (row.checkout.expiresAt ?? 0)) return row
      ensure(ctx.now - row.checkout.startedAt > 30_000, "正在创建支付会话", 409)
    }
    row.currency = "CNY"
    row.amount = row.cnyPrice
    row.checkout = { provider: channel, openedMerchant:account, automatic: false, key: row.checkout?.key ?? nonce(), startedAt: ctx.now, mode }
    return row
  }, { orderId: input.orderId })
  const active = row.checkout!
  const format = (url: string) => channel === "wechat" && mode === "pc" ? { qr: paymentQR(url) } : { url }
  if (active.url) return format(active.url)
  const returnUrl = checkoutReturn(origin, row, input.locale)
  const bill = { origin, returnUrl, mode, number: active.key, total: row.amount, subject: product.brand + " " + row.planId } as const
  const url = channel === "alipay" ? await alipay(env, bill) : await wechat(env, bill, ip)
  await mutate((s, ctx) => {
    const order = s.orders.find(o => o.id === row.id && o.userId === ctx.user?.id)
    ensure(order?.status === "pending" && order.checkout?.key === active.key &&
      order.checkout.startedAt === active.startedAt, "订单状态已改变", 409)
    order.checkout.url = url
    order.checkout.expiresAt = ctx.now + (channel === "wechat" && mode === "pc" ? 110 * 60_000 : 4 * 60_000)
  }, { orderId: row.id })
  return format(url)
}

export async function domestic(req: Request, raw: string, env: ProviderEnv, mutate: Mutate,
                               channel: Channel, webhook: boolean, ip: string) {
  if (!webhook) {
    // 仅接受由指定的直连反向代理重写的单一 X-Real-IP，忽略任意转发链。
    if (channel === "wechat" && env.WECHAT_TRUSTED_PROXY_IP && ip === env.WECHAT_TRUSTED_PROXY_IP) {
      ip = req.headers.get("x-real-ip")?.trim() ?? ""
    }
    return Response.json(await session(channel, env, mutate, object(JSON.parse(raw)), ip))
  }
  const ali = channel === "alipay"
  const expected = ali ? "application/x-www-form-urlencoded" : "application/json"
  ensure(req.headers.get("content-type")?.split(";")[0].toLowerCase().trim() === expected, "回调格式错误", 415)
  const info = ali ? await aliNotice(env, raw) : await wxNotice(env, req.headers, raw)
  if (info) {
    ensure(/^[a-f0-9]{32}$/.test(info.number), "商户订单号格式不正确", 400)
    await mutate((s, ctx) => {
      ensure(ctx.user === null, "仅允许支付回调", 403)
      const order = s.orders.find(o => o.checkout?.provider === channel && o.checkout.key === info.number)
      ensure(order?.currency === "CNY" && order.amount === info.total &&
        (!info.mode || order.checkout?.mode === info.mode), "回执与人民币订单不符", 409)
      const reference = channel + ":" + info.trade
      const binding=order.checkout!, account=domesticAccount(env,channel)
      ensure((!binding.openedMerchant || binding.openedMerchant===account) && (!binding.paidMerchant || binding.paidMerchant===account),"收款商户不符",409)
      if (info.refund || info.partial) {
        ensure(order.reference === reference, "退款与原支付不符或等待原支付回执", 409)
        if(order.status==="refunded") return
        const prior=binding.refund
        ensure(!prior || prior.account===account && prior.charge===info.trade && prior.gross===info.total,"退款商户或金额不符",409)
        const confirmed=binding.refund={...prior,account,charge:info.trade,gross:info.total,revision:(prior?.revision??0)+1,
          observedRefund:true,state:info.refund ? "succeeded" : "partial",checkedAt:ctx.now}
        if(info.refund){
          ensure(merchantRefundEffects(order),"请先恢复订单使用的权益模块",409)
          confirmProviderRefund(s,order,ctx.now,confirmed)
        }
      } else {
        binding.paidMerchant=account
        execute(s, ctx, "system.pay", { orderId: order.id, amount: info.total, currency: "CNY", reference })
      }
    }, { checkoutKey: info.number })
  }
  return ali ? new Response("success") : new Response(null, { status: 204 })
}

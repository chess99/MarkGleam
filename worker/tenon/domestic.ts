// Adapted from TenonBox a35ae7a for MarkGleam Pages and D1. See LICENSE and NOTICE.
import {
  sign,
  verify,
  bytes,
  unbase64,
  canonical,
  cents,
  wxVerify,
  wxRequest,
} from './domestic-client'
import { ensure, https, object, string } from './http'
import type { Env as ProviderEnv } from '../env'
type Notice = {
  number: string
  trade: string
  total: number
  refund: boolean
  partial?: boolean
  mode?: 'pc' | 'h5'
}
type Bill = {
  number: string
  total: number
  subject: string
  mode: 'pc' | 'h5'
  origin: string
  returnUrl: string
  expires: number
}
export async function alipay(env: ProviderEnv, bill: Bill) {
  const wap = bill.mode === 'h5'
  const params = {
    app_id: env.ALIPAY_APP_ID!,
    sign_type: 'RSA2',
    format: 'JSON',
    charset: 'utf-8',
    version: '1.0',
    method: wap ? 'alipay.trade.wap.pay' : 'alipay.trade.page.pay',
    timestamp: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' '),
    notify_url: bill.origin + '/api/payments/alipay/webhook',
    return_url: bill.returnUrl,
    biz_content: JSON.stringify({
      out_trade_no: bill.number,
      total_amount: (bill.total / 100).toFixed(2),
      subject: bill.subject,
      time_expire: new Date(bill.expires + 8 * 3600000)
        .toISOString()
        .slice(0, 19)
        .replace('T', ' '),
      product_code: wap ? 'QUICK_WAP_WAY' : 'FAST_INSTANT_TRADE_PAY',
    }),
  }
  const signature = await sign(env.ALIPAY_PRIVATE_KEY!, canonical(params))
  return (
    'https://openapi.alipay.com/gateway.do?' + new URLSearchParams({ ...params, sign: signature })
  )
}

export async function aliNotice(env: ProviderEnv, raw: string): Promise<Notice | null> {
  const form = new URLSearchParams(raw)
  const fields: Record<string, string> = Object.create(null)
  for (const [key, value] of form) {
    ensure(/^[a-zA-Z0-9_]+$/.test(key) && !Object.hasOwn(fields, key), '回调参数格式错误', 400)
    fields[key] = value
  }
  const { sign, sign_type, ...params } = fields
  ensure(
    sign && sign_type === 'RSA2' && params.charset?.toLowerCase() === 'utf-8',
    '回调签名参数无效',
    400,
  )
  await verify(env.ALIPAY_PUBLIC_KEY!, sign, canonical(params))
  ensure(
    params.app_id === env.ALIPAY_APP_ID &&
      params.seller_id === env.ALIPAY_SELLER_ID &&
      params.notify_type === 'trade_status_sync',
    '应用、商家或通知类型不符',
    400,
  )
  for (const name of ['currency', 'trans_currency', 'settle_currency']) {
    ensure(!params[name] || params[name] === 'CNY', '支付币种不符', 400)
  }
  const total = cents(params.total_amount)
  const refund = params.trade_status === 'TRADE_CLOSED'
  if (refund && !params.refund_fee) return null
  const refundAmount = params.refund_fee ? cents(params.refund_fee) : 0
  ensure(refundAmount <= total, '退款金额异常', 409)
  if (refundAmount > 0 && refundAmount === total && !refund) return null
  if (!refund && !['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(params.trade_status)) return null
  ensure(/^\d{1,64}$/.test(params.trade_no), '交易标识无效', 400)
  return {
    number: params.out_trade_no,
    trade: params.trade_no,
    total,
    refund: refund && refundAmount === total,
    partial: refundAmount > 0 && refundAmount < total,
  }
}

export async function wechat(env: ProviderEnv, bill: Bill, ip: string) {
  const h5 = bill.mode === 'h5'
  const path = '/v3/pay/transactions/' + (h5 ? 'h5' : 'native')
  const data = JSON.stringify({
    time_expire: new Date(bill.expires).toISOString().replace(/\.\d{3}Z$/, '+00:00'),
    appid: env.WECHAT_APP_ID,
    mchid: env.WECHAT_MCH_ID,
    description: bill.subject,
    out_trade_no: bill.number,
    notify_url: bill.origin + '/api/payments/wechat/webhook',
    amount: { total: bill.total, currency: 'CNY' },
    ...(h5 && {
      scene_info: { payer_client_ip: ip.replace(/^::ffff:/i, ''), h5_info: { type: 'Wap' } },
    }),
  })
  const { response, reply } = await wxRequest(env, 'POST', path, data)
  ensure(response.ok, '微信支付下单失败，请核对商户设置')
  if (h5) {
    const url = https(reply.h5_url)
    ensure(url.hostname === 'wx.tenpay.com' || url.hostname === 'wxpay.weixin.qq.com')
    url.searchParams.set('redirect_url', bill.returnUrl)
    return url.href
  }
  const code = string(reply.code_url)
  const target = new URL(code)
  ensure(
    code.length <= 134 &&
      target.protocol === 'weixin:' &&
      target.host === 'wxpay' &&
      ['/bizpayurl', '/bizpayurl/up'].includes(target.pathname) &&
      target.searchParams.has('pr'),
  )
  return code
}

export async function wxNotice(
  env: ProviderEnv,
  headers: Headers,
  raw: string,
): Promise<Notice | null> {
  await wxVerify(env, headers, raw)
  const event = object(JSON.parse(raw))
  const refund = event.event_type === 'REFUND.SUCCESS'
  if (!refund && event.event_type !== 'TRANSACTION.SUCCESS') return null
  const resource = object(event.resource)
  ensure(
    event.resource_type === 'encrypt-resource' &&
      resource.algorithm === 'AEAD_AES_256_GCM' &&
      resource.original_type === (refund ? 'refund' : 'transaction'),
    '微信回调类型无效',
    400,
  )
  const key = await crypto.subtle.importKey(
    'raw',
    bytes(env.WECHAT_API_V3_KEY!),
    'AES-GCM',
    false,
    ['decrypt'],
  )
  const plain = await crypto.subtle
    .decrypt(
      {
        name: 'AES-GCM',
        iv: bytes(string(resource.nonce)),
        additionalData: bytes(
          typeof resource.associated_data === 'string' ? resource.associated_data : '',
        ),
      },
      key,
      unbase64(string(resource.ciphertext)),
    )
    .catch(() => null)
  ensure(plain, '微信回调解密失败', 400)
  const payload = object(JSON.parse(new TextDecoder().decode(plain)))
  const amount = object(payload.amount)
  ensure(
    payload.mchid === env.WECHAT_MCH_ID &&
      Number.isSafeInteger(amount.total) &&
      (amount.currency === 'CNY' || (refund && amount.currency === undefined)),
    '商户、金额或币种不符',
    400,
  )
  if (refund) {
    ensure(payload.refund_status === 'SUCCESS' && payload.refund_id, '退款通知无效', 400)
    ensure(
      Number.isSafeInteger(amount.refund) &&
        Number(amount.refund) > 0 &&
        Number(amount.refund) <= Number(amount.total),
      '退款金额异常',
      409,
    )
  } else {
    ensure(
      payload.appid === env.WECHAT_APP_ID &&
        payload.trade_state === 'SUCCESS' &&
        (payload.trade_type === 'MWEB' || payload.trade_type === 'NATIVE'),
      '交易状态不符',
      400,
    )
  }
  return {
    number: string(payload.out_trade_no),
    trade: string(payload.transaction_id),
    total: amount.total as number,
    refund: refund && amount.refund === amount.total,
    partial: refund && Number(amount.refund) < Number(amount.total),
    mode: refund ? undefined : payload.trade_type === 'MWEB' ? 'h5' : 'pc',
  }
}

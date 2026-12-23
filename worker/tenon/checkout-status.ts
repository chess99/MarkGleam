// Adapted from TenonBox a35ae7a for MarkGleam Pages and D1. See LICENSE and NOTICE.
import type { Env } from '../env'
import { aliRequest, cents, wxRequest } from './domestic-client'
import { ensure, object, string } from './http'

type DomesticOrder = {
  id: string
  mode: string
  amount_cents: number
  provider: 'wechat' | 'alipay'
}
export type CheckResult =
  | { status: 'pending' | 'closed' | 'awaiting-notice' }
  | { status: 'paid'; trade: string }

export async function domesticStatus(env: Env, row: DomesticOrder): Promise<CheckResult> {
  const number = row.id
  if (row.provider === 'alipay') {
    const r = await aliRequest(env, 'alipay.trade.query', { out_trade_no: number })
    if (r.code === '40004' && r.sub_code === 'ACQ.TRADE_NOT_EXIST') return { status: 'pending' }
    ensure(
      r.code === '10000' &&
        r.out_trade_no === number &&
        cents(string(r.total_amount)) === row.amount_cents &&
        (!r.seller_id || r.seller_id === env.ALIPAY_SELLER_ID) &&
        [r.currency, r.trans_currency, r.settle_currency, r.pay_currency].every(
          (c) => c === undefined || c === 'CNY',
        ),
      'mismatch',
      409,
    )
    if (r.trade_status === 'TRADE_CLOSED') return { status: 'closed' }
    if (r.trade_status === 'WAIT_BUYER_PAY') return { status: 'pending' }
    ensure(
      (r.trade_status === 'TRADE_SUCCESS' || r.trade_status === 'TRADE_FINISHED') &&
        /^\d{1,64}$/.test(string(r.trade_no)),
      'mismatch',
      409,
    )
    // 普通查单不包含完整的退款历史，不用这个响应直接发放永久权益。
    return { status: 'awaiting-notice' }
  }
  const { response, reply: r } = await wxRequest(
    env,
    'GET',
    '/v3/pay/transactions/out-trade-no/' +
      number +
      '?mchid=' +
      encodeURIComponent(env.WECHAT_MCH_ID!),
  )
  if (response.status === 404 && r.code === 'ORDER_NOT_EXIST') return { status: 'pending' }
  ensure(
    response.ok &&
      r.appid === env.WECHAT_APP_ID &&
      r.mchid === env.WECHAT_MCH_ID &&
      r.out_trade_no === number,
    'mismatch',
    409,
  )
  if (r.trade_state === 'CLOSED') return { status: 'closed' }
  if (r.trade_state === 'NOTPAY') return { status: 'pending' }
  if (r.trade_state !== 'SUCCESS') return { status: 'awaiting-notice' }
  const amount = object(r.amount)
  const trade = string(r.transaction_id)
  ensure(
    /^\d{1,64}$/.test(trade) &&
      r.trade_type === (row.mode === 'h5' ? 'MWEB' : 'NATIVE') &&
      amount.total === row.amount_cents &&
      amount.currency === 'CNY',
    'mismatch',
    409,
  )
  if (
    amount.payer_total !== row.amount_cents ||
    (amount.payer_currency && amount.payer_currency !== 'CNY')
  )
    return { status: 'awaiting-notice' }
  return { status: 'paid', trade }
}

export async function closeDomestic(env: Env, row: DomesticOrder) {
  if (row.provider === 'alipay') {
    const r = await aliRequest(env, 'alipay.trade.close', { out_trade_no: row.id })
    // 电脑网站支付在打开收银台前可能尚未建单。旧链接仍须由用户弃用。
    ensure(
      (r.code === '10000' && r.out_trade_no === row.id) ||
        (r.code === '40004' && r.sub_code === 'ACQ.TRADE_NOT_EXIST'),
      'close_failed',
      409,
    )
  } else {
    const { response } = await wxRequest(
      env,
      'POST',
      '/v3/pay/transactions/out-trade-no/' + row.id + '/close',
      JSON.stringify({ mchid: env.WECHAT_MCH_ID }),
    )
    ensure(response.status === 204, 'close_failed', 409)
  }
}

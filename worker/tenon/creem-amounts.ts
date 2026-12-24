// Adapted from TenonBox for MarkGleam Pages and D1. See LICENSE and NOTICE.
import { ensure, string } from './http'

type Row = Record<string, unknown>
const positive = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0

// Creem 的 order 以商品币种记账，transaction / refund 以买家实际支付币种记账。
// 只比较同币种、同口径的金额，使用渠道给出的换汇快照，不自行推算汇率。
export function orderTotals(order: Row, mode: string) {
  ensure(
    order.currency === 'USD' &&
      positive(order.amount) &&
      positive(order.amount_paid) &&
      order.amount_paid === order.amount_due &&
      order.amount_paid >= order.amount &&
      !order.discount &&
      !order.discount_amount &&
      !order.fx_discount_amount &&
      (order.mode === undefined || order.mode === mode),
    'Creem 原订单金额或环境不符',
    409,
  )
  const converted = order.fx_currency != null
  const currency = converted ? order.fx_currency : order.currency
  const amount = converted ? order.fx_amount : order.amount
  const paid = converted ? order.fx_amount_paid : order.amount_paid
  ensure(
    typeof currency === 'string' &&
      /^[A-Z]{3}$/.test(currency) &&
      positive(amount) &&
      positive(paid) &&
      paid >= amount &&
      (!converted || paid === order.fx_amount_due),
    'Creem 换汇金额不完整',
    409,
  )
  return { price: order.amount, gross: order.amount_paid, currency, amount, paid }
}

export function checkTransaction(order: Row, tx: Row, mode: string) {
  const totals = orderTotals(order, mode)
  ensure(
    tx.mode === mode &&
      tx.id === string(order.transaction) &&
      tx.order === string(order.id) &&
      tx.currency === totals.currency &&
      tx.amount === totals.amount &&
      tx.amount_paid === totals.paid &&
      !tx.discount_amount,
    'Creem 交易与原订单不符',
    409,
  )
  return totals
}

export function fullRefund(refund: Row, tx: Row, mode: string) {
  ensure(
    tx.mode === mode &&
      (refund.mode === undefined || refund.mode === mode) &&
      (refund.refund_currency == null || refund.refund_currency === tx.currency),
    'Creem 退款环境或币种不符',
    400,
  )
  if (tx.status !== 'refunded') return false
  ensure(
    positive(tx.amount_paid) &&
      positive(tx.refunded_amount) &&
      tx.refunded_amount <= tx.amount_paid,
    'Creem 退款金额无效',
    400,
  )
  return tx.refunded_amount === tx.amount_paid
}

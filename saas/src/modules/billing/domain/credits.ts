import { failure, message, type StoredMessage } from '../../../contracts/messages.ts'
import type { Fulfillment } from "./fulfillment.ts"
import { check, log, mine, owned, requireItem } from "../../../domain/model.ts"
import type { DomainState } from '../../../domain/model.ts'
import type { Batch } from './model.ts'

type Reservation = { id:string; userId:string; cost:number; holds:{batchId:string; amount:number}[] }

type Entry = DomainState["ledger"][number]

function record(s: DomainState, userId: string, now: number, type: Entry["type"], amount: number,
                reason: StoredMessage, sourceId: string) {
  s.ledger.unshift({ ...owned(userId, now), type, amount, reason, sourceId })
}

function expired(batch: Batch, now: number) {
  return batch.expiresAt !== undefined && batch.expiresAt <= now
}

// 查询只投影到期记录，下一次写事务才会落账。到期事件沿用批次 ID，重复读取保持一致。
function expiry(batch: Batch): Entry {
  return {
    id: batch.id, userId: batch.userId, createdAt: batch.expiresAt!, type: "expire",
    amount: -batch.remaining, reason: message('ledger.expire'), sourceId: batch.id,
  }
}
export function expire(s: DomainState, now: number) {
  for (const batch of s.batches) {
    if (batch.remaining > 0 && expired(batch, now)) {
      s.ledger.unshift(expiry(batch))
      batch.remaining = 0
    }
  }
}

export function wallet(s: DomainState, userId: string, now: number, reserved = 0) {
  const ledger = mine(s.ledger, userId)
  for (const batch of mine(s.batches, userId)) {
    if (batch.remaining > 0 && expired(batch, now)) ledger.push(expiry(batch))
  }
  ledger.sort((a, b) => b.createdAt - a.createdAt)
  if (s.walletTotals) return { ...s.walletTotals, ledger }
  return { balance: ledger.reduce((n, e) => n + e.amount, s.openingBalance ?? 0), reserved, ledger }
}

function available(s: DomainState, userId: string) {
  return mine(s.batches, userId).filter(b => b.remaining > 0)
    .sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity) || a.createdAt - b.createdAt)
}

// 外部退款必须能入账。已花积分先从其余批次抵扣，差额在账本中形成负余额。
// 后续授予或任务解冻也先偿还该差额，避免临时赠额到期后重复追缴。
function offset(s: DomainState, userId: string, now: number) {
  const lots = available(s, userId)
  let due = lots.reduce((n, b) => n + b.remaining, 0) - wallet(s, userId, now).balance
  for (const lot of lots) {
    if (due <= 0) break
    const amount = Math.min(lot.remaining, due)
    lot.remaining -= amount
    lot.spent += amount
    due -= amount
  }
}

export function grant(s: DomainState, userId: string, now: number, amount: number, reason: StoredMessage,
                      expiresAt?: number, orderId?: string, batchId?: string) {
  const batch = { ...owned(userId, now), ...(batchId && { id: batchId }), remaining: amount, spent: 0, expiresAt, orderId }
  s.batches.unshift(batch)
  record(s, userId, now, "grant", amount, reason, orderId ?? batch.id)
  if (expired(batch, now)) expire(s, now)
  offset(s, userId, now)
}

function debit(s: DomainState, userId: string, now: number, amount: number, spent: boolean) {
  check(Number.isSafeInteger(amount) && amount > 0, failure('error.credits.unavailable'))
  expire(s, now)
  check(wallet(s, userId, now).balance >= amount, failure('error.credits.unavailable'), 409)
  let remaining = amount
  for (const lot of available(s, userId)) {
    const take = Math.min(remaining, lot.remaining)
    lot.remaining -= take
    if (spent) lot.spent += take
    remaining -= take
    if (!remaining) break
  }
  check(remaining === 0, failure('error.credits.unavailable'), 409)
}

// 已在当前事务中交付的业务可以直接消费积分。外部异步任务仍应使用预占和结算。
export function consume(s: DomainState, userId: string, now: number, amount: number, sourceId: string) {
  debit(s, userId, now, amount, true)
  record(s, userId, now, 'consume', -amount, message('ledger.usage', {amount}), sourceId)
}

export function deduct(s: DomainState, userId: string, now: number, amount: number, reason: string) {
  debit(s, userId, now, amount, false)
  const id = crypto.randomUUID()
  record(s, userId, now, 'deduct', -amount, message('ledger.note', { name: reason }), id)
  return id
}

export function reserve(s: DomainState, reservation: Reservation, now: number) {
  const { userId, cost } = reservation
  check(wallet(s, userId, now).balance >= cost, failure('error.credits.insufficient'), 409)
  let left = cost
  for (const lot of available(s, userId)) {
    const amount = Math.min(left, lot.remaining)
    reservation.holds.push({ batchId: lot.id, amount })
    lot.remaining -= amount
    left -= amount
    if (left === 0) break
  }
  check(left === 0, failure('error.credits.unavailable'), 409)
  record(s, userId, now, "reserve", -cost, message('ledger.reserve'), reservation.id)
}

export function settleCredits(s: DomainState, reservation: Reservation, now: number, success: boolean) {
  let returned = 0, withdrawn = 0
  for (const { batchId, amount } of reservation.holds) {
    const lot = requireItem(s.batches.find(b => b.id === batchId))
    if (success) lot.spent += amount
    else if (lot.refunded) withdrawn += amount
    else if (!expired(lot, now)) {
      lot.remaining += amount
      returned += amount
    }
  }
  const { userId, cost } = reservation
  if (success) {
    record(s, userId, now, "consume", 0, message('ledger.consume', { amount: cost }), reservation.id)
    return
  } else {
    const loss = { withdrawn, expired: cost - returned - withdrawn }
    record(s, userId, now, "release", returned, message('task.failed', loss), reservation.id)
    offset(s, userId, now)
    return loss
  }
}

function reclaim(s: DomainState, orderId: string, now: number) {
  const batch = s.batches.find(b => b.orderId === orderId)
  if (!batch || batch.refunded) return
  record(s, batch.userId, now, "refund", -(batch.remaining + batch.spent), message('ledger.refund'), orderId)
  batch.remaining = 0
  batch.refunded = true
  offset(s, batch.userId, now)
}

export const credits: Fulfillment = {
  id: "credits",
  paid(s, order, now) {
    if (!order.credits) return
    grant(s, order.userId, now, order.credits, message('ledger.purchase'), order.periodEnd, order.id)
    log(s, order.userId, now, { kind: 'order.paid', resourceId: order.id }, { amount: order.credits }, 'title.paid')
  },
  refunded(s, order, now) {
    if (!order.credits) return
    if (order.stripeRefund?.state === "succeeded" || order.checkout?.refund?.state === "succeeded") {
      // 已核实渠道全额退款时，只收回该订单尚未使用的余额。预占按原任务结算。
      for (const batch of s.batches.filter(b => b.orderId === order.id && !b.refunded)) {
        record(s, batch.userId, now, "refund", -batch.remaining, message('ledger.refundRemaining'), order.id)
        batch.remaining = 0
        batch.refunded = true
      }
    } else reclaim(s, order.id, now)
    log(s, order.userId, now, { kind: 'order.refunded', resourceId: order.id }, { amount: order.credits }, 'title.refunded')
  },
}

import type { Fulfillment } from "./fulfillment.ts"
import { check, log, mine, owned, requireItem } from "./model.ts"
import type { Batch, DomainState, Task } from "./model.ts"

type Entry = DomainState["ledger"][number]

function record(s: DomainState, userId: string, now: number, type: Entry["type"], amount: number,
                reason: string, sourceId: string) {
  s.ledger.unshift({ ...owned(userId, now), type, amount, reason, sourceId })
}

function expired(batch: Batch, now: number) {
  return batch.expiresAt !== undefined && batch.expiresAt <= now
}

// 查询只投影到期记录，下一次写事务才会落账。到期事件沿用批次 ID，重复读取保持一致。
function expiry(batch: Batch): Entry {
  return {
    id: batch.id, userId: batch.userId, createdAt: batch.expiresAt!, type: "expire",
    amount: -batch.remaining, reason: "积分到期", sourceId: batch.id,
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

export function wallet(s: DomainState, userId: string, now: number) {
  const ledger = mine(s.ledger, userId)
  for (const batch of mine(s.batches, userId)) {
    if (batch.remaining > 0 && expired(batch, now)) ledger.push(expiry(batch))
  }
  ledger.sort((a, b) => b.createdAt - a.createdAt)
  if (s.walletTotals) return { ...s.walletTotals, ledger }
  const reserved = mine(s.tasks, userId).reduce((n, t) => t.status === "pending" ? n + t.cost : n, 0)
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

export function grant(s: DomainState, userId: string, now: number, amount: number, reason: string,
                      expiresAt?: number, orderId?: string, batchId?: string) {
  const batch = { ...owned(userId, now), ...(batchId && { id: batchId }), remaining: amount, spent: 0, expiresAt, orderId }
  s.batches.unshift(batch)
  record(s, userId, now, "grant", amount, reason, orderId ?? batch.id)
  if (expired(batch, now)) expire(s, now)
  offset(s, userId, now)
}

export function deduct(s: DomainState, userId: string, now: number, amount: number, reason: string) {
  expire(s, now)
  check(wallet(s, userId, now).balance >= amount, "可用积分不足", 409)
  let remaining = amount
  for (const lot of available(s, userId)) {
    const take = Math.min(remaining, lot.remaining)
    lot.remaining -= take
    remaining -= take
    if (!remaining) break
  }
  check(remaining === 0, "可用积分不足", 409)
  const id = crypto.randomUUID()
  record(s, userId, now, 'deduct', -amount, reason, id)
  return id
}

// @module ai
export function reserve(s: DomainState, task: Task, now: number) {
  const { userId, cost } = task
  check(wallet(s, userId, now).balance >= cost, "积分不足", 409)
  let left = cost
  for (const lot of available(s, userId)) {
    const amount = Math.min(left, lot.remaining)
    task.holds.push({ batchId: lot.id, amount })
    lot.remaining -= amount
    left -= amount
    if (left === 0) break
  }
  check(left === 0, "可用积分不足", 409)
  record(s, userId, now, "reserve", -cost, "生成任务预占", task.id)
}

export function settle(s: DomainState, task: Task, now: number, success: boolean, error?: string) {
  check(task.status === "pending", "任务已经结束", 409)
  if (task.progress) {
    if (success) task.progress = "delivered"
    else if (task.progress === "storing" || task.progress === "legacy_inflight") task.progress = "storage_unconfirmed"
    else if (error === "等待生成超时") task.progress = task.progress === "dispatching" ? "dispatch_unconfirmed" : "timed_out"
    else if (error === "付款已退回，任务取消") task.progress = "cancelled"
  }
  delete task.chatDraft
  delete task.nextPollAt
  delete task.pollingAt
  task.finishedAt = now
  task.status = success ? "succeeded" : "failed"
  let returned = 0, withdrawn = 0
  for (const { batchId, amount } of task.holds) {
    const lot = requireItem(s.batches.find(b => b.id === batchId))
    if (success) lot.spent += amount
    else if (lot.refunded) withdrawn += amount
    else if (!expired(lot, now)) {
      lot.remaining += amount
      returned += amount
    }
  }
  const { userId, cost } = task
  if (success) {
    record(s, userId, now, "consume", 0, `生成完成，已扣除预占的 ${cost} 点`, task.id)
    log(s, userId, now, { kind: 'task.succeeded', resourceId: task.id }, "生成任务已完成", "作品已就绪")
  } else {
    task.error = error ?? "生成失败"
    const reason = returned === cost ? "任务失败，预占已释放" : [
      "任务失败", ...(withdrawn ? [`${withdrawn} 点所属订单已退款`] : []),
      ...(cost - returned > withdrawn ? [`${cost - returned - withdrawn} 点已到期`] : []),
    ].join("，")
    record(s, userId, now, "release", returned, reason, task.id)
    offset(s, userId, now)
    log(s, userId, now, { kind: 'task.failed', resourceId: task.id }, reason, "任务未完成")
  }
}
// @end

export function reclaim(s: DomainState, orderId: string, now: number) {
  const batch = s.batches.find(b => b.orderId === orderId)
  if (!batch || batch.refunded) return
  // @module ai
  for (const task of mine(s.tasks, batch.userId)) {
    if (task.status === "pending" && task.holds.some(h => h.batchId === batch.id)) {
      settle(s, task, now, false, "付款已退回，任务取消")
    }
  }
  // @end
  record(s, batch.userId, now, "refund", -(batch.remaining + batch.spent), "订单退款，收回积分", orderId)
  batch.remaining = 0
  batch.refunded = true
  offset(s, batch.userId, now)
}

export const credits: Fulfillment = {
  id: "credits",
  paid(s, order, now) {
    if (!order.credits) return
    grant(s, order.userId, now, order.credits, "订单到账", order.periodEnd, order.id)
    log(s, order.userId, now, { kind: 'order.paid', resourceId: order.id }, `订单已支付，到账 ${order.credits} 点`, "支付成功")
  },
  refunded(s, order, now) {
    if (!order.credits) return
    if (order.stripeRefund?.state === "succeeded" || order.checkout?.refund?.state === "succeeded") {
      // 已核实渠道全额退款时，只收回该订单尚未使用的余额。预占按原任务结算。
      for (const batch of s.batches.filter(b => b.orderId === order.id && !b.refunded)) {
        record(s, batch.userId, now, "refund", -batch.remaining, "全额退款，收回本单剩余积分", order.id)
        batch.remaining = 0
        batch.refunded = true
      }
    } else reclaim(s, order.id, now)
    log(s, order.userId, now, { kind: 'order.refunded', resourceId: order.id }, "订单已退款，相关积分已扣回", "退款完成")
  },
}

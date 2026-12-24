import type { Fulfillment } from "./fulfillment.ts"
import { bool, int, operation, str, webUrl } from "./operation.ts"
import { settings } from "./catalog.ts"
import type { DomainState, Order } from "./model.ts"
import { check, owned, requireItem, log } from "./model.ts"

export const submission: Fulfillment = {
  id: "submission",
  paid(s, order, now) {
    const entry = s.submissions.find(e => e.orderId === order.id)
    if (!entry) return
    entry.status = "pending"
    log(s, order.userId, now, { kind: 'submission.queued', resourceId: entry.id }, "展示申请已提交审核", "支付成功")
  },
  refunded(s, order, now) {
    const entry = s.submissions.find(e => e.orderId === order.id)
    if (!entry) return
    entry.status = "rejected"
    log(s, order.userId, now, { kind: 'submission.refunded', resourceId: entry.id }, "展示申请已退回并退款", "退款完成")
  },
}

const fields = { title: str(150), url: str(2048), body: str(4000) }
const id = str(), reason = str(500), revision = int(1_000_000, 0)
const cover = str(12, ["none", "hills", "weave", "orbit"])
type Entry = DomainState["submissions"][number]

function eligible(s: DomainState, entry: Entry, expected?: number) {
  check((entry.reviewVersion ?? 0) === (expected ?? 0), "投稿已经更新，请刷新后重试", 409)
  check(s.orders.some(o => o.id === entry.orderId && o.userId === entry.userId &&
    o.planId === "submission" && o.status === "paid"), "找不到已付款的投稿订单", 409)
}
function takeDown(s: DomainState, entry: Entry, now: number, expected: number, note?: string) {
  eligible(s, entry, expected)
  check(entry.status === "approved", "只能下架已公开的投稿", 409)
  entry.status = "withdrawn"
  entry.reviewNote = note
  entry.reviewVersion = expected + 1
  log(s, entry.userId, now, { kind: 'submission.unpublished', resourceId: entry.id }, "项目已下架；原订单保留，可修改后重新送审", "已下架")
}

export const publishing = [
  operation("user", "submission.create", "创建付费展示订单", fields, { cover },
    (s, { user, now, providers }, a) => {
      const order: Order = { ...owned(user.id, now), amount: settings(s).submissionPrice, currency: "USD",
        cnyPrice: providers?.cnyPrices?.submission, planId: "submission", credits: 0, interval: "once", status: "pending" }
      const entry = { ...owned(user.id, now), ...a, url: webUrl(a.url), orderId: order.id, status: "unpaid" as const }
      s.orders.unshift(order)
      s.submissions.unshift(entry)
      log(s, user.id, now, { kind: 'submission.created', resourceId: entry.id }, "创建展示申请")
      s.events.push({ eventType: "submission.create", userId: user.id, aggregateId: entry.id, occurredAt: now,
        facts: { actorId: user.id, orderId: order.id } })
      return { id: entry.id, orderId: order.id }
    }, { approval: true }),
  operation("user", "submission.mine", "读取本人投稿详情", { id }, {}, (s, { user }, a) =>
    requireItem(s.submissions.find(e => e.id === a.id && e.userId === user.id)), { read: true }),
  operation("admin", "submission.review", "发布投稿或退回修改，不变更订单", { id, approve: bool }, { reason, revision }, (s, ctx, a) => {
    const entry = requireItem(s.submissions.find(e => e.id === a.id))
    eligible(s, entry, a.revision)
    check(entry.status === "pending", "该申请不在待审状态", 409)
    check(a.approve || a.reason, "请填写修改意见")
    entry.status = a.approve ? "approved" : "correction"
    entry.reviewVersion = (entry.reviewVersion ?? 0) + 1
    entry.reviewNote = a.approve ? undefined : a.reason
    log(s, entry.userId, ctx.now, { kind: a.approve ? 'submission.approved' : 'submission.changesRequested', resourceId: entry.id }, a.approve ? "展示申请已通过并发布" : "请在「我的提交」查看意见并修改，重新送审无需付款", "审核完成")
  }),
  operation("user", "submission.resubmit", "修改本人已退回或下架的投稿并重新送审", { id, revision, ...fields }, { cover }, (s, { user, now }, a) => {
    const entry = requireItem(s.submissions.find(e => e.id === a.id && e.userId === user.id))
    eligible(s, entry, a.revision)
    check(entry.status === "correction" || entry.status === "withdrawn", "当前状态不能重新送审", 409)
    Object.assign(entry, { title: a.title, url: webUrl(a.url), body: a.body, cover: a.cover ?? entry.cover,
      status: "pending", reviewVersion: a.revision + 1, reviewNote: undefined })
    log(s, user.id, now, { kind: 'submission.resubmitted', resourceId: entry.id }, "修改稿已提交审核，沿用原订单", "等待审核")
  }, { approval: true }),
  operation("user", "submission.withdraw", "下架本人已公开投稿，不退款", { id, revision }, {}, (s, { user, now }, a) =>
    takeDown(s, requireItem(s.submissions.find(e => e.id === a.id && e.userId === user.id)), now, a.revision), { approval: true }),
  operation("admin", "submission.unpublish", "下架已公开投稿并向作者说明原因，不退款", { id, revision, reason }, {}, (s, { now }, a) =>
    takeDown(s, requireItem(s.submissions.find(e => e.id === a.id)), now, a.revision, a.reason)),
]

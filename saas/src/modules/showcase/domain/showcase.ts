import { failure } from '../../../contracts/messages.ts'
import type { Fulfillment } from "../../billing/domain/fulfillment.ts"
import { bool, int, operation, str, webUrl } from "../../../domain/operation.ts"
import { checkQuote, expected, requireSales } from '../../billing/domain/catalog.ts'
import { submissionFee } from './model.ts'
import type { DomainState } from '../../../domain/model.ts'
import type { Order } from '../../billing/domain/model.ts'
import { check, owned, requireItem, log } from "../../../domain/model.ts"

export const submission: Fulfillment = {
  id: "submission",
  paid(s, order, now) {
    const entry = s.submissions.find(e => e.orderId === order.id)
    if (!entry) return
    entry.status = "pending"
    log(s, order.userId, now, { kind: 'submission.queued', resourceId: entry.id }, undefined, 'title.paid')
  },
  refundedBeforeGrant(s, order) {
    const entry = s.submissions.find(item => item.orderId === order.id)
    if (entry?.status === 'unpaid') entry.status = 'rejected'
  },
  refunded(s, order, now, effects) {
    const entry = s.submissions.find(e => e.orderId === order.id)
    if (!entry) return
    entry.status = "rejected"
    if (effects) effects.showcase = true
    log(s, order.userId, now, { kind: 'submission.refunded', resourceId: entry.id }, undefined, 'title.refunded')
  },
}

const fields = { title: str(150), url: str(2048), body: str(4000) }
const id = str(), reason = str(500), revision = int(1_000_000, 0)
const cover = str(12, ["none", "hills", "weave", "orbit"])
type Entry = DomainState["submissions"][number]

function eligible(s: DomainState, entry: Entry, expected: number) {
  check(entry.reviewVersion === expected, failure('error.submission.changed'), 409)
  check(s.orders.some(o => o.id === entry.orderId && o.userId === entry.userId &&
    o.planId === "submission" && o.status === "paid"), failure('error.submission.unpaid'), 409)
}
function takeDown(s: DomainState, entry: Entry, now: number, expected: number, note?: string) {
  eligible(s, entry, expected)
  check(entry.status === "approved", failure('error.submission.unpublished'), 409)
  entry.status = "withdrawn"
  entry.reviewNote = note
  entry.reviewVersion = expected + 1
  log(s, entry.userId, now, { kind: 'submission.unpublished', resourceId: entry.id }, undefined, 'title.unpublished')
}

export const publishing = [
  operation("admin", "submission.settings", "调整投稿审核费，单位为美元分", { submissionPrice: int(100_000_000) }, {},
    (s, { user, now }, input) => {
      s.showcaseSettings = input
      log(s, user.id, now, { kind: 'settings.showcase' })
    }),
  operation("user", "submission.create", "创建付费展示订单", fields, {
    cover, expectedPrice: expected.expectedPrice, expectedCnyPrice: expected.expectedCnyPrice,
  }, (s, ctx, {expectedPrice, expectedCnyPrice, ...a}) => {
      requireSales(ctx)
      const {user, now, providers} = ctx
      const order: Order = { ...owned(user.id, now), amount: submissionFee(s), currency: "USD",
        cnyPrice: providers?.cnyPrices?.submission, planId: "submission", credits: 0, interval: "once", status: "pending" }
      checkQuote(order, {expectedPrice, expectedCnyPrice})
      const entry = { ...owned(user.id, now), ...a, url: webUrl(a.url), orderId: order.id, reviewVersion: 0, status: "unpaid" as const }
      s.orders.unshift(order)
      s.submissions.unshift(entry)
      log(s, user.id, now, { kind: 'submission.created', resourceId: entry.id })
      s.events.push({ eventType: "submission.create", userId: user.id, aggregateId: entry.id, occurredAt: now,
        facts: { actorId: user.id, orderId: order.id } })
      return { id: entry.id, orderId: order.id }
    }, { approval: true }),
  operation("user", "submission.mine", "读取本人投稿详情", { id }, {}, (s, { user }, a) =>
    requireItem(s.submissions.find(e => e.id === a.id && e.userId === user.id)), { read: true }),
  operation("admin", "submission.review", "发布投稿或退回修改，不变更订单", { id, revision, approve: bool }, { reason }, (s, ctx, a) => {
    const entry = requireItem(s.submissions.find(e => e.id === a.id))
    eligible(s, entry, a.revision)
    check(entry.status === "pending", failure('error.submission.notPending'), 409)
    check(a.approve || a.reason, failure('error.submission.feedbackRequired'))
    entry.status = a.approve ? "approved" : "correction"
    entry.reviewVersion++
    entry.reviewNote = a.approve ? undefined : a.reason
    log(s, entry.userId, ctx.now, { kind: a.approve ? 'submission.approved' : 'submission.changesRequested', resourceId: entry.id }, undefined, 'title.review')
  }),
  operation("user", "submission.resubmit", "修改本人已退回或下架的投稿并重新送审", { id, revision, ...fields }, { cover }, (s, { user, now }, a) => {
    const entry = requireItem(s.submissions.find(e => e.id === a.id && e.userId === user.id))
    eligible(s, entry, a.revision)
    check(entry.status === "correction" || entry.status === "withdrawn", failure('error.submission.resubmitDenied'), 409)
    Object.assign(entry, { title: a.title, url: webUrl(a.url), body: a.body, cover: a.cover ?? entry.cover,
      status: "pending", reviewVersion: a.revision + 1, reviewNote: undefined })
    log(s, user.id, now, { kind: 'submission.resubmitted', resourceId: entry.id }, undefined, 'title.waiting')
  }, { approval: true }),
  operation("user", "submission.withdraw", "下架本人已公开投稿，不退款", { id, revision }, {}, (s, { user, now }, a) =>
    takeDown(s, requireItem(s.submissions.find(e => e.id === a.id && e.userId === user.id)), now, a.revision), { approval: true }),
  operation("admin", "submission.unpublish", "下架已公开投稿并向作者说明原因，不退款", { id, revision, reason }, {}, (s, { now }, a) =>
    takeDown(s, requireItem(s.submissions.find(e => e.id === a.id)), now, a.revision, a.reason)),
]

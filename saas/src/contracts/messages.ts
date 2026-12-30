import type { TimelineContext } from './timeline.ts'

type Pair = readonly [zh: string, en: string]
type Language = 'zh' | 'en'
type Activity = TimelineContext['kind']
export type MessageParams = {
  name?: string
  admin?: boolean
  amount?: number
  days?: number
  lifetime?: boolean
  withdrawn?: number
  expired?: number
  beforeGrant?: boolean
  provider?: 'Stripe' | 'Creem'
}
type Copy = Pair | ((params: MessageParams) => Pair)

// 事件编码和参数是持久化契约。用户填写的商品名、文章标题和备注只作为数据插入一次。
function membership({ name, days, amount, lifetime }: MessageParams): Pair {
  if (lifetime) return [`已获赠 ${name} 永久会员`, `You received lifetime access to ${name}.`]
  return amount
    ? [`获得 ${name} 会员 ${days} 天和 ${amount} 点积分`, `Received ${days} days of ${name} membership and ${amount} credits.`]
    : [`获得 ${name} 会员 ${days} 天`, `Received ${days} days of ${name} membership.`]
}
function failed({ withdrawn, expired }: MessageParams): Pair {
  if (withdrawn && expired) return [`任务失败，${withdrawn} 点所属订单已退款，${expired} 点已到期`,
    `Generation failed. ${withdrawn} credits belonged to a refunded order and ${expired} had expired.`]
  if (withdrawn) return [`任务失败，${withdrawn} 点所属订单已退款`, `Generation failed. ${withdrawn} credits belonged to a refunded order.`]
  if (expired) return [`任务失败，${expired} 点已到期`, `Generation failed. ${expired} credits had expired.`]
  return ['任务失败，预占已释放', 'Generation failed. Reserved credits were released.']
}

const activity: Record<Activity, Copy> = {
  'account.disabled': ['账户已停用', 'Account disabled.'],
  'account.enabled': ['账户已恢复', 'Account restored.'],
  'account.roleChanged': ({ admin }) => admin ? ['已授权管理员', 'Administrator role granted.'] : ['已移除管理员权限', 'Administrator role removed.'],
  'account.signup': ({ amount, days }) => amount
    ? [`已收到 ${amount} 点新用户积分，有效期 ${days} 天`, `Received ${amount} signup credits, valid for ${days} days.`]
    : ['已完成注册', 'Registration complete.'],
  'article.published': ({ name }) => [`发布文章《${name}》`, `Published “${name}”.`],
  'article.removed': ({ name }) => [`归档文章《${name}》`, `Archived “${name}”.`],
  'commission.accrued': ({ days }) => days
    ? [`推广佣金将在 ${days} 天后解冻`, `Commission becomes available after ${days} days.`]
    : ['受邀用户已付款，推广佣金已到账', 'The referred customer paid. Commission was credited.'],
  'commission.reversed': ['受邀用户订单已退款，相关佣金已撤回', 'The referred order was refunded and its commission was reversed.'],
  'conversation.deleted': ['已删除对话', 'Conversation deleted.'],
  'credits.granted': ({ amount }) => [`管理员发放了 ${amount} 点积分`, `Administrator granted ${amount} credits.`],
  'credits.deducted': ({ amount }) => [`管理员扣除了 ${amount} 点积分`, `Administrator deducted ${amount} credits.`],
  'credits.redeemed': ({ amount }) => [`成功兑换 ${amount} 点积分`, `Redeemed ${amount} credits.`],
  'redemption.enabled': ({ name }) => [`恢复兑换码尾号 ${name}`, `Redemption code ending in ${name} enabled.`],
  'redemption.disabled': ({ name }) => [`停用兑换码尾号 ${name}`, `Redemption code ending in ${name} disabled.`],
  'redemption.revoked': ({ amount }) => [`兑换已撤销，收回 ${amount} 点未使用积分`, `Redemption revoked. ${amount} unused credits reclaimed.`],
  'membership.granted': membership,
  'membership.redeemed': membership,
  'order.created': ({ name }) => [`创建 ${name} 订单`, `Created an order for ${name}.`],
  'order.paid': ({ amount }) => amount ? [`订单已支付，到账 ${amount} 点`, `Payment received. ${amount} credits added.`] : ['订单已支付', 'Payment received.'],
  'order.refunded': ({ beforeGrant, amount }) => beforeGrant
    ? ['此订单在开通前已全额退款', 'This order was fully refunded before activation.']
    : amount ? ['订单已退款，相关积分已扣回', 'Order refunded. Associated credits were reclaimed.'] : ['订单已退款', 'Order refunded.'],
  'partner.approved': ['渠道推广申请已通过', 'Your partner application was approved.'],
  'partner.rejected': ['渠道推广申请已退回', 'Your partner application was returned.'],
  'plan.updated': ({ name }) => [`已更新商品 ${name}`, `Updated product ${name}.`],
  'settings.billing': ['已调整注册赠送积分', 'Signup bonus updated.'],
  'settings.showcase': ['已调整投稿费', 'Listing review fee updated.'],
  'settings.commission': ['已调整推广分佣与提现规则', 'Commission and withdrawal rules updated.'],
  'submission.created': ['创建展示申请', 'Showcase submission created.'],
  'submission.queued': ['展示申请已提交审核', 'Showcase submission queued for review.'],
  'submission.refunded': ['展示申请已退回并退款', 'Showcase submission returned and refunded.'],
  'submission.resubmitted': ['修改稿已提交审核，沿用原订单', 'Revision submitted using the original order.'],
  'submission.approved': ['展示申请已通过并发布', 'Showcase submission approved and published.'],
  'submission.changesRequested': ['请在「我的提交」查看意见并修改，重新送审无需付款', 'Read the feedback in My submissions and revise. No new payment is required.'],
  'submission.unpublished': ['项目已下架，可沿用原订单修改并重新送审', 'Showcase unpublished. Revise and resubmit using the original order.'],
  'subscription.renewalStopped': ({ provider }) => provider
    ? [`${provider} 自动续费已关闭，本期权益保留至到期日`, `${provider} renewal stopped. Benefits remain available until the end of the term.`]
    : ['订阅将在本期结束时终止', 'The subscription ends after the current term.'],
  'subscription.renewalResumed': ({ provider }) => [`${provider} 已恢复自动续费`, `${provider} auto-renewal resumed.`],
  'task.failed': failed,
  'task.deleted': ['已从作品库删除', 'Work removed from your library.'],
  'task.submitted': ({ amount }) => [`已提交任务，预占 ${amount} 点`, `Task submitted. ${amount} credits reserved.`],
  'task.succeeded': ['生成任务已完成', 'Generation completed.'],
  'ticket.closed': ['工单已关闭', 'Support ticket closed.'],
  'ticket.opened': ['已提交工单', 'Support ticket submitted.'],
  'ticket.replied': ['工单有新回复', 'There is a new reply to your ticket.'],
  'ticket.reopened': ['工单已重新打开', 'Support ticket reopened.'],
  'trial.accepted': ({ name }) => [`已开始 ${name} 试用`, `Started a trial of ${name}.`],
  'trial.invited': ({ name }) => [`收到 ${name} 试用邀请，可到账单中领取`, `You were invited to try ${name}. Open Billing to accept.`],
  'trial.revoked': ({ amount }) => [`试用邀请已撤销，收回 ${amount} 点未使用积分`, `Trial revoked. ${amount} unused credits reclaimed.`],
  'withdrawal.canceled': ['退款后佣金不足，提现申请已撤销', 'Withdrawal cancelled due to insufficient commission after a refund.'],
  'withdrawal.requested': ['提现申请已提交', 'Withdrawal request submitted.'],
  'withdrawal.paid': ['提现已打款', 'Withdrawal paid.'],
  'withdrawal.rejected': ['申请已驳回，佣金已退回', 'Withdrawal declined. Commission was returned.'],
}

const labels = {
  'ledger.signup': ['注册赠送', 'Signup credit grant'],
  'ledger.admin': ['管理员发放', 'Administrator grant'],
  'ledger.purchase': ['订单到账', 'Order credited'],
  'ledger.redeem': ['兑换码充值', 'Code redemption'],
  'ledger.expire': ['积分到期', 'Credits expired'],
  'ledger.reserve': ['生成任务预占', 'Reserved for generation'],
  'ledger.gift': ['管理员赠送会员', 'Gift membership'],
  'ledger.membership': ['会员码兑换', 'Membership code redemption'],
  'ledger.revoke': ['兑换撤销，收回该笔未使用积分', 'Redemption reversed. Unused credits reclaimed.'],
  'ledger.trial': ['邀请试用积分', 'Invited trial credits'],
  'ledger.trialRevoked': ['终止试用，收回未使用积分', 'Trial ended. Unused credits reclaimed.'],
  'ledger.refund': ['订单退款，收回积分', 'Order refunded. Credits reclaimed.'],
  'ledger.refundRemaining': ['全额退款，收回本单剩余积分', 'Full refund; remaining credits from this order reclaimed.'],
  'ledger.consume': ({ amount }) => [`生成完成，已扣除预占的 ${amount} 点`, `Generation completed. ${amount} reserved credits consumed.`],
  'ledger.usage': ({ amount }) => [`使用 ${amount} 点积分`, `Spent ${amount} credits`],
  'ledger.note': ({ name = '' }) => [name, name],
  'input.invalid': ({ name }) => [`参数 ${name} 格式不正确`, `Invalid value for ${name}.`],
} satisfies Record<string, Copy>

const titles = {
  'title.partner': ['推广申请', 'Partner application'],
  'title.withdrawal': ['提现状态变更', 'Withdrawal update'],
  'title.commission': ['佣金调整', 'Commission adjustment'],
  'title.membership': ['会员权益到账', 'Membership granted'],
  'title.redemption': ['兑换权益变更', 'Redemption update'],
  'title.redeemed': ['兑换成功', 'Redemption complete'],
  'title.stopped': ['已停止续费', 'Renewal stopped'],
  'title.canceled': ['已取消续费', 'Renewal cancelled'],
  'title.ready': ['作品已就绪', 'Your work is ready'],
  'title.failed': ['任务未完成', 'Task did not complete'],
  'title.paid': ['支付成功', 'Payment received'],
  'title.refunded': ['退款完成', 'Refund complete'],
  'title.welcome': ['欢迎加入', 'Welcome'],
  'title.grant': ['积分到账', 'Credits received'],
  'title.deduct': ['积分调整', 'Credit adjustment'],
  'title.waiting': ['等待审核', 'Awaiting review'],
  'title.unpublished': ['已下架', 'Unpublished'],
  'title.review': ['审核完成', 'Review complete'],
  'title.reply': ['客服回复', 'Support reply'],
  'title.service': ['服务状态更新', 'Service update'],
  'title.invite': ['试用邀请', 'Trial invitation'],
  'title.trial': ['试用已开始', 'Trial started'],
  'title.revoked': ['试用已撤销', 'Trial revoked'],
  'title.reward': ['推广奖励', 'Referral reward'],
} as const satisfies Record<string, Pair>

const errors = {
  "error.partner.exists": ["已有申请或已通过审核","An application already exists or has been approved."],
  "error.application.closed": ["申请已处理","This application has already been processed."],
  "error.review.self": ["请另一位管理员审核本人申请","Another administrator must review your own application."],
  "error.review.reasonRequired": ["请说明退回原因","Give a reason for returning the application."],
  "error.partner.unapproved": ["需要先通过渠道审核","Channel approval is required first."],
  "error.channel.limit": ["渠道已存在或达到 32 条上限","This channel already exists or the limit of 32 has been reached."],
  "error.payout.duplicate": ["打款凭据已登记","This payment reference has already been recorded."],
  "error.commission.insufficient": ["可分配佣金不足","Not enough commission is available to allocate."],
  "error.membership.recurringRequired": ["会员权益需要月付或年付方案","Membership requires a monthly or annual plan."],
  "error.membership.active": ["其他会员方案尚未到期","Another membership plan is still active."],
  "error.membership.expiryRange": ["会员到期时间超出范围","The membership expiry date is out of range."],
  "error.membership.duration": ["请选择永久赠送或填写会员天数，两者只能选一项","Choose lifetime access or specify a duration in days."],
  "error.membership.lifetimeOnly": ["只有买断商品可以赠送永久会员","Only a lifetime plan can be gifted permanently."],
  "error.membership.pending": ["请先处理该账户的待付款订单","Resolve this account’s pending order before granting lifetime access."],
  "error.sales.paused": ["暂不接受新订单。已有订单可在账单中查看。", "New orders are paused. You can still manage existing orders in Billing."],
  "error.quote.changed": ["商品报价已变化，请刷新页面或从账单查看待支付订单","The quote changed. Refresh the page or check Billing for a pending order."],
  "error.plan.invalidId": ["商品编号不符合要求","Invalid product ID."],
  "error.plan.lifetimeRestricted": ["买断站只能修改原商品的名称、美元价格及上架状态","Only the name, USD price and availability of the lifetime plan can be changed."],
  "error.credits.positive": ["积分必须大于零","Credits must be positive."],
  "error.plan.fixedInterval": ["不能更改已有商品的计费周期","The billing interval of an existing product cannot be changed."],
  "error.signup.lifetimeCredits": ["买断站不发放注册积分","Lifetime plans do not include signup credits."],
  "error.redemption.lifetimeOnly": ["请选择买断商品的会员权益","Select the lifetime plan for this membership code."],
  "error.redemption.chooseBenefit": ["请选择积分或限时会员中的一项","Choose either credits or a time-limited membership."],
  "error.redemption.quoteChanged": ["额度已变化，请重新预览","The allowance changed. Preview again."],
  "error.redemption.limit": ["整批可发放的积分或会员天数超过上限","The total credits or membership days in this batch exceed the limit."],
  "error.redemption.unverified": ["历史兑换没有可核对的积分或会员凭证，不能自动撤销","The original grant cannot be verified. This redemption cannot be automatically revoked."],
  "error.redemption.noGrant": ["缺少兑换凭证","The redemption record is incomplete."],
  "error.redemption.expired": ["兑换码已失效","This redemption code is no longer valid."],
  "error.redemption.used": ["已使用该兑换码","You already used this redemption code."],
  "error.redemption.paused": ["兑换活动已暂停","This redemption campaign is paused."],
  "error.redemption.participated": ["已参加该兑换活动","You already participated in this campaign."],
  "error.redemption.incomplete": ["兑换码权益不完整","The redemption terms are incomplete."],
  "error.plan.cannotRenew": ["此商品不支持续订","This item cannot be renewed."],
  "error.membership.alreadyLifetime": ["已拥有永久权益","You already have lifetime access."],
  "error.subscription.stopFirst": ["请先停止自动续费并等待本期结束","Stop automatic renewal and wait for the current term to end."],
  "error.subscription.pending": ["已有其他订阅订单待支付","Another subscription order is awaiting payment."],
  "error.subscription.renewOnly": ["订阅尚未到期，请使用续费入口","Your subscription is still active. Use the renewal option."],
  "error.subscription.alreadyRenewed": ["本周期已续费","This term has already been renewed."],
  "error.order.settled": ["订单已结算","This order has already been settled."],
  "error.payment.referenceUsed": ["支付凭证已使用","This payment reference has already been used."],
  "error.refund.notPaid": ["仅已支付订单可退款","Only paid orders can be refunded."],
  "error.order.processed": ["该订单或付款凭证已处理","The order or payment has already been processed."],
  "error.refund.unconfirmed": ["退款未确认","The refund is not confirmed."],
  "error.subscription.invalidBinding": ["订阅渠道绑定无效","Invalid subscription provider binding."],
  "error.subscription.sessionMismatch": ["订阅和结账会话不符","The subscription does not match the checkout session."],
  "error.subscription.priceMismatch": ["订阅价格或间隔不符","The subscription price or interval does not match."],
  "error.invoice.invalidPeriod": ["账期不正确","Invalid billing period."],
  "error.invoice.conflict": ["发票与历史记录不符","The invoice differs from the existing record."],
  "error.invoice.firstProcessed": ["首次付款已处理","The first payment has already been processed."],
  "error.invoice.firstRequired": ["首期支付尚未确认","The first payment is not yet confirmed."],
  "error.invoice.overlap": ["订阅账期重叠","Subscription billing periods overlap."],
  "error.signup.missingUser": ["缺少新用户","No new user was supplied."],
  "error.credits.unavailable": ["可用积分不足","Not enough available credits."],
  "error.credits.insufficient": ["积分不足","Not enough credits."],
  "error.task.ended": ["任务已经结束","This task has already finished."],
  "error.fulfillment.duplicate": ["履约处理器编号为空或已注册","The fulfillment handler ID is missing or already registered."],
  "error.ai.unconfigured": ["生成服务尚未配置","The generation service is not configured."],
  "error.conversation.notFound": ["对话不存在","Conversation not found."],
  "error.conversation.pending": ["请等待本轮对话完成","Wait for the current response to finish."],
  "error.chat.modelUnavailable": ["对话模型未启用","This chat model is not enabled."],
  "error.work.notFound": ["作品不存在","Work not found."],
  "error.work.pending": ["生成中的作品不能删除","A work in progress cannot be deleted."],
  "error.record.notFound": ["记录不存在","Record not found."],
  "error.auth.browserRequired": ["需要已授权的网页会话","An authorized browser session is required."],
  "error.auth.signIn": ["请先登录","Please sign in."],
  "error.auth.admin": ["需要管理员权限","Administrator access is required."],
  "error.auth.serverOnly": ["仅允许服务端调用","This action is server-only."],
  "error.input.object": ["参数必须为对象","Parameters must be an object."],
  "error.input.undeclared": ["包含未声明的参数","The request contains undeclared parameters."],
  "error.payment.requiresCallback": ["生产环境需要服务商回调","Production payments require a provider callback."],
  "error.url.invalid": ["网址格式不正确","Enter a valid URL."],
  "error.url.httpsRequired": ["请使用 HTTPS 网址","Use an HTTPS URL."],
  "error.article.invalidSlug": ["请使用文字、数字和连字符组成文章路径","Use letters, numbers and hyphens for the article URL."],
  "error.article.slugTaken": ["文章路径已存在","This article URL is already in use."],
  "error.promotion.invalid": ["促销码须为 3 至 32 位字母、数字、横线或下划线","Use 3–32 letters, digits, hyphens or underscores for the promotion code."],
  "error.promotion.expired": ["此商品的促销码无效或已过期","This promotion code is invalid or expired for this product."],
  "error.promotion.tooSmall": ["当前币种金额过小，无法产生折扣","The amount is too small to discount in this currency."],
  "error.promotion.missing": ["缺少促销码","Enter a promotion code."],
  "error.promotion.quoteChanged": ["折后报价或待付订单已变化，请重新核价或查看已有订单","The quote or pending order changed. Request a new quote or check the existing order."],
  "error.promotion.invalidExpiry": ["截止时间须晚于当前时间和生效时间","The deadline must follow both the current time and the start time."],
  "error.promotion.duplicate": ["该促销码已存在；不能覆盖已发放的规则","This code already exists. Issued promotion rules cannot be overwritten."],
  "error.submission.changed": ["投稿已经更新，请刷新后重试","This submission changed. Refresh it and try again."],
  "error.submission.unpaid": ["找不到已付款的投稿订单","No paid order was found for this submission."],
  "error.submission.unpublished": ["只能下架已公开的投稿","Only a published submission can be taken down."],
  "error.submission.notPending": ["该申请不在待审状态","This submission is not awaiting review."],
  "error.submission.feedbackRequired": ["请填写修改意见","Provide revision feedback."],
  "error.submission.resubmitDenied": ["当前状态不能重新送审","This submission cannot be resubmitted in its current state."],
  "error.subscription.periodChanged": ["订阅周期已变化","The subscription period changed."],
  "error.ticket.closed": ["工单已关闭","This ticket is closed."],
  "error.ticket.notClosed": ["只能重开已关闭的工单","Only closed tickets can be reopened."],
  "error.trial.alreadyMember": ["已有有效订阅或赠送会员，无需叠加试用","You already have an active subscription or gifted membership."],
  "error.trial.active": ["已有未结束的试用或邀请","An active trial or invitation already exists."],
  "error.trial.ownerRequired": ["请用本人账户登录领取","Sign in to your own account to accept."],
  "error.trial.ended": ["邀请已结束","This invitation has ended."],
  "error.trial.revoked": ["邀请或试用已撤销","This invitation or trial has been revoked."],
  "error.payment.currencyMismatch": ["支付币种不符","The payment currency does not match."],
  "error.payment.amountMismatch": ["支付金额不符","The payment amount does not match."],
  "error.subscription.originalProvider": ["请通过原支付渠道停止自动续费","Stop automatic renewal through the original payment provider."],
  "error.subscription.inactive": ["订阅未生效","This subscription is inactive."],
  "error.subscription.notFound": ["暂无订阅","No subscription found."],
  "error.chat.resumeRequired": ["请从对话流恢复本轮","Resume this turn from the conversation stream."],
  "error.fulfillment.missing": ["请先恢复订单使用的权益模块","Restore the required fulfillment modules before settling this order."],
  "error.task.timeout": ["等待生成超时","Task timed out. Reserved credits released."],
  "error.task.failed": ["生成失败","Task failed. Reserved credits released."],
  "error.task.refunded": ["付款已退回，任务取消","Payment refunded. Task cancelled."],
  "error.task.missingResult": ["缺少任务结果","The task result is missing."],
  "error.withdrawal.minimum": ["低于起提金额","Below the minimum withdrawal amount."],
  "error.withdrawal.insufficient": ["可提现佣金不足","Not enough commission is available to withdraw."],
  "error.withdrawal.referenceRequired": ["请提供已完成的线下打款流水号","Enter the reference for the completed external payout."],
  "error.signup.alreadyGranted": ["已发放注册权益","Signup benefits have already been granted."],
  "error.referral.self": ["不可邀请自己","You cannot invite yourself."],
} as const satisfies Record<string, Pair>

export type NotificationTitle = keyof typeof titles
type MessageCode = Activity | keyof typeof errors | keyof typeof labels | NotificationTitle
const catalog: Record<MessageCode, Copy> = { ...activity, ...labels, ...titles, ...errors }
export type StoredMessage = string & { readonly message: unique symbol }

export function message(code: MessageCode, params?: MessageParams): StoredMessage {
  return JSON.stringify({ code, params }) as StoredMessage
}

export function renderMessage(value: string, language: Language): string | undefined {
  if (!value.startsWith('{')) return
  let entry: { code: MessageCode; params?: MessageParams }
  try { entry = JSON.parse(value) } catch { return }
  if (typeof entry.code !== 'string' || !Object.hasOwn(catalog, entry.code)) return
  const copy = catalog[entry.code]
  const pair = typeof copy === 'function' ? copy(entry.params ?? {}) : copy
  return pair[language === 'zh' ? 0 : 1]
}

export type Failure = { code: keyof typeof errors | 'input.invalid'; params?: MessageParams }
export function failure(code: Failure['code'], params?: MessageParams): Failure {
  return { code, params }
}

export class DomainError extends Error {
  readonly status: number
  readonly code: Failure['code']
  readonly params?: MessageParams
  readonly payload: StoredMessage
  constructor(problem: Failure, status: number) {
    const payload = message(problem.code, problem.params)
    super(renderMessage(payload, 'zh'))
    this.name = 'DomainError'
    this.code = problem.code
    this.params = problem.params
    this.status = status
    this.payload = payload
  }
}

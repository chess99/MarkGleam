# 业务接口补充

与 contract.md 一致。个人工作区列表在 state.data 下，最新的排在最前，工单内的 messages 按对话先后排列。以下为补充字段和行为。id、userId、orderId 等一律为字符串。订单金额按 currency 以分计，未指定时为 USD。国内收款使用独立人民币报价，见 [支付渠道](domestic.md)。

- plans 默认含 spark（一次性 $9，100 点），studio-month（月 $19，300 点），studio-year（年 $190，3600 点）。注册赠 30 点，有效期 30 天。balance 为可用，reserved 为预占。ledger 追加字段 type 为 grant、reserve、consume、release、expire、refund，amount 为可用变动，reason 为中文。orders.status 为 pending、paid、refunded，含 userId。subscription.status 为 active、canceled、expired。billing.checkout 和 billing.renew 返回 {orderId,order}，billing.order {orderId} 查询本人订单状态，cancel 停止续费，权益到期保留。billing.pay / billing.refund 仅沙盒。billing.pay 同键重试返回原结果，使用新键确认已结算订单返回 409。管理员 credits.grant 可附 reason。
- costs 为 {image:4,text:1,music:6,video:10}。tasks.status 为 pending、succeeded、failed，可附带 style 和 error。style 如 alpine:3:4。沙盒前端按需触发 ai.finish。非文本作品按需从本人媒体接口读取，图片为 SVG、音乐为 WAV、视频为动态 SVG。文本直接展示，真实服务的媒体保留 HTTPS 链接。
- post.list 查询已发布文章摘要，post.get {slug} 读取正文。post.publish {id?,title,slug,body,category?} 支持编辑，post.remove {id} 下架。tickets 为本人，status 为 open（等待客服）、replied（等待客户）或 closed，附 userId、createdAt。ticket.close {id} 关闭；ticket.reopen {id} 仅限本人重开已关闭的工单。
- referralCode 为个人邀请码，注册时 ref 传入。credits.redeem {code}。管理员 redeem.create {amount,limit,days} 返回 {code}，limit 为总次数，每人限一次，days 为有效天数。
- affiliate 为 {invited,available,pending,paid}，符合条件的美元订单默认按实付金额的 20% 计算佣金，withdrawals 为 [{id,userId,amount,account,status,createdAt}]，affiliate.withdraw {amount,account} 最低 100 分。管理员 affiliate.decide {id,approve:boolean} 确认已线下支付或驳回，status 为 pending、paid、rejected。
- 投稿价默认 500 美分。作者调用 `submission.create {title,url,body,cover?}` 返回 `{id,orderId}`，已付款才进入待审。作者可使用 `submission.mine {id}` 获取完整私有详情（含修改意见及版本）。见[投稿状态与权限](contract.md#投稿状态与权限)。
- 首屏 timeline 为 [{id,body,createdAt}]，notifications 为 [{id,title,createdAt,read:boolean}]，my.notifications 返回通知正文，notification.read {} 全部标为已读。state.data.admin 仅管理员可见，包含 plans、funnel 和 overview。全站明细通过[分页操作](commerce.md)查询。
- Agent 可调用 workspace.read {} 读取本人视图，管理员另可调用 admin.read {}。system.* 为服务端专用，含 signup {ref?}、pay {orderId,amount,currency:'USD',reference}、refund {orderId}、finish {taskId,success:boolean,output?,error?}。用户 API key 由平台负责。

## 结算边界

- 定价来自订单创建时的目录快照。支付凭证全站唯一，重复支付回调、退款回调、退款后原支付回调均不会重新发放。生产环境仅接受服务端结算。订阅手动预付，月末基于 UTC 自然月计算，早续日从上期结束日起算，允许提前购买下一期，积分支付成功即发放，过期时间为对应周期结束。待付款续费复用同一订单。默认不自动扣款。Stripe 与 Creem 自动续费需分别配置，各按渠道已付账期结算，详见 [服务商配置](providers.md)。
- 积分批次先用到期时间较早的，再用较早发放的。可用账本在预占时扣款，完成时记录 0 变动。失败释放至原批次，其中过期部分不再可用。查询可即时看到到期扣减，下一次处理该工作区积分时落账。一次性套餐、兑换码积分长期有效，积分兑换码本身有有效期。credits.grant 支持可选 days。
- 沙盒及非 Stripe 渠道的全额退款会取消涉及该订单批次的待处理任务，未花费且已过期的积分无需收回。已花费部分先扣其他批次，再将差额作为负余额结转，后续新积分或任务释放时优先抵扣。撤销相应佣金时按从新到旧撤销超额待提现申请，已打款的差额由未来佣金抵扣。Stripe 渠道只收回本单未消费的余额，保留已花积分及其他来源。正式付费展示退款按渠道确认下架并退回申请，具体操作见《服务商配置与结算》。
- 私人通知 outbox 是站内收件箱。workspace.read 按本人身份返回业务数据，即使是管理员也不附带全站视图，后者单独授权 admin.read。生成等外发配置参见 providers.md。

## 领域事件与外发通知

每次写事务从空的 `DomainState.events` 开始。注册、开工单、申请提现、创建投稿分别追加 `auth.register`、`ticket.open`、`affiliate.withdraw`、`submission.create`。支付和退款在全部履约成功后追加 `order.paid`、`order.refunded`。

`write()` 排空本次事件，为每个已启用的渠道各写一条 `outbox_deliveries`，与业务数据原子提交。未配置渠道时直接清空。事件数组不写入业务表，也不进入 `GET /api/state`。单独写审计记录不会触发通知。预演和待审批操作只在副本上运行，审批执行成功后才提交事件。

投递在事务外进行。同一事件在不同渠道共享 eventId，投递租约和重试次数按渠道独立管理。中断后可能重投，接收方按 eventId 去重。站内收件箱 `DomainState.outbox` 独立写入 `inbox_messages`。

## 生成任务恢复

正式环境先提交首次派发时间和服务商，再发送请求。再次调用时按持久化状态处理。

| 待处理任务 | 恢复行为 | 超时起点和时长 |
| --- | --- | --- |
| 尚未派发 | 有效期内可首次领取 | 创建后 3600 秒 |
| 已派发，未保存预测编号 | 等待原请求结束，禁止再次派发 | 首次派发后 300 秒 |
| 已保存预测编号 | 仅用原编号查询，轮询不延长时限 | 首次派发后 3600 秒 |

超过时限后，下一次维护或相关请求将任务标为失败并释放预占，已到期部分不返还。迟到的结果无法覆盖终态。释放本地积分无法撤销已经发生的上游费用。

## 对话与历史

- ai.chat {prompt,id?} 创建或继续对话，返回 {id,taskId}。每轮预占 1 点，沙盒通过 ai.finish 完成，正式服务与其他生成任务共用 POST /api/ai/run。仅允许同一会话单轮在途。
- data.conversations 只包含本人会话，按最近提问时间倒序排列。首屏只返回最近 20 个会话的摘要。my.conversations 分页读取摘要，my.conversation 分页读取 turns。标题取首轮 prompt，与当前轮次页无关。每一轮保留 prompt、output、status 等任务字段。对话与创作任务分开展示。上下文只传递本会话最近成功的 12 轮，连同当前请求最多 48000 个 UTF-16 代码单元。切换模型会把相关上下文传给所选模型服务商。沙盒使用本地规则回应，无外部推理。
- ai.deleteChat {id} 删除本人已结束会话的消息和输出，不改变已结算的积分账本。Agent 调用删除需审批。服务商保留政策、平台安全日志和备份独立于此操作。历史任务无需迁移，未含 conversationId 的记录继续归入作品库。

文章可选填 category，首尾空白自动清理，最多 40 个 UTF-16 代码单元。编辑时未填写或传空白会清除原分类。

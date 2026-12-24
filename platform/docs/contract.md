# 应用接口

### 推广与期间报表

- 本人：`affiliate.apply {reason}`；`affiliate.portal {}` 返回本人申请、渠道和注册/付款计数；`affiliate.channel {label}`、`affiliate.channelState {id,active}`；`affiliate.myLines {query?,offset?,limit?}` 不接受替代 userId，不返回买家或收款资料。
- 管理员网页会话：`affiliate.applications`（搜索、状态和分页），`affiliate.review {id,approve,note?}`（不能审批自己的申请，退回须说明）；`affiliate.lines {query?,userId?,offset?,limit?}`、`affiliate.withdrawals`；`affiliate.decide {id,approve,reference?}` 登记线下打款或退回，生产确认已打款须附流水号。所有写操作使用统一 Idempotency-Key，账户归属和当前状态在事务中重验。
- `affiliate.payoutExport` 仅限管理员网页会话；`billing.periodReport` 可由管理员会话或获该权限的管理员令牌只读调用。两者都接收 `{start,end,zone}`。日期为 `YYYY-MM-DD` 且含首尾，时区仅 `UTC`/`Asia/Shanghai`。导出按申请时间，不含收款账户；报表按付款、退款各自本地入账日，原币分为单位，同币种对比前期，不合并换算、不返回利润。未授权或匿名读取会被拒绝。详见 [商务运营](commerce.md)。


开发时默认地址为 http://127.0.0.1:5173。业务接口使用 JSON，时间戳为 Unix 毫秒，ID 为字符串。金额使用对应币种的最小单位，USD 和 CNY 均以分存储。支付会话、外部回调与模拟结账的规则见 [支付与模型](providers.md) 和 [人民币收款](domestic.md)。

## 选择入口

| 入口 | 调用者 | 结果 |
| --- | --- | --- |
| `GET /api/state` | 浏览器 | 当前用户、站点公开配置、个人历史首屏及管理员概要 |
| `GET /api/tasks/:id/media.svg`、`GET /api/tasks/:id/media.wav` | 本人浏览器会话 | 沙盒成功任务的矢量图、动态图或音频，支持 `?download=1` |
| `POST /api/ai/stream` | 本人浏览器会话、同源 JSON | 领取或续读已有对话轮次；`snapshot` 是该轮已保存全文，详见[生成服务](providers.md)。不能预占新任务或更改模型。 |
| `POST /api/ai/run` | 本人浏览器会话 | 正式环境领取或查询任务，返回当前状态 |
| `GET /api/posts` | 访客或登录用户 | 搜索已发布文章，返回摘要页和分类 |
| `GET /api/posts/:slug` | 访客或登录用户 | 返回单篇正文及同分类文章摘要 |
| `GET /api/showcase` | 公开 | 搜索审核通过的项目，按页返回 |
| `GET /api/operations` | 会话或 Bearer 令牌 | 当前身份在已启用模块中可用的操作及 JSON Schema |
| `GET /api/openapi.json` | 开发者 | 业务操作 OpenAPI 描述 |
| `POST /api/actions/{name}` | 会话或 Bearer 令牌 | 按操作定义读取数据或提交写请求 |
| `POST /api/mcp` | Bearer 令牌 | 无状态 MCP 工具发现、预览、调用 |

浏览器用同源 HttpOnly Cookie，POST 请求需携带同源 Origin 和 JSON 请求体。成功后读取响应结果并按需刷新状态。常规 HTTP 失败使用非 2xx 和 error 字段，MCP 调用还需检查 JSON-RPC error 与 result.isError。敏感操作返回待审批单时，业务数据尚未变更。

## 文章检索

内容模块启用时，`GET /api/posts?query=版画&category=设计&limit=10&offset=0` 返回 `{items,total,categories}`。`query` 最长 254 字符，匹配标题、正文、分类或路径中的字面子串。`category` 最长 40 字符，精确匹配。两者留空表示不限。`limit` 默认 25，范围 1–100，`offset` 默认 0，须为非负整数。结果按更新时间和编号倒序，`total` 为筛选后的总数，`categories` 为全部已发布文章的非空分类去重列表。

摘要字段为 `id、slug、title、category、createdAt、updatedAt、excerpt`，未分类时省略 `category`。`GET /api/posts/:slug` 按编码后的路径查找，直接返回单篇文章对象，含 `body` 和最多三条 `related` 摘要，未命中返回 404。两种响应均排除作者账户编号。登录会话和已授权令牌可调用 `post.list` 查询同样的摘要页，或用 `post.get {slug}` 获取单篇正文，后者不附关联列表。

## 公开项目

启用展示模块后，`GET /api/showcase?query=版画&limit=12&offset=0` 返回 `{total,items}`。查询只读，无需登录或审批。筛选范围仅含已通过的投稿，按创建时间、编号倒序排列。每项包含 `id、title、url、body、createdAt`，选择过内置封面的项目另有 `cover`。

`query` 去除首尾空白后最长 254 字符，按字面子串匹配名称或简介，留空表示不限。`limit` 默认为 12，允许 1 至 50 的整数。`offset` 默认为 0，须为非负整数。`total` 为匹配总数，跳过全部结果后 `items` 为空数组。

`GET /api/state` 的 `data.showcase` 和 `workspace.read` 的 `showcase` 保留为空数组。浏览器首屏的 `data.submissions` 只含本人投稿摘要，省略简介。完整记录可通过 `my.submissions` 分页读取。

## 订单和个人历史

`POST /api/payments/stripe/refund` 不属于可委托的 actions 操作。需要已验证的站点管理员浏览器会话；本人确认按钮即授权向原支付渠道退款，没有另一级审批。输入 `{orderId,action:"record"|"check"}`，或 `{orderId,action:"submit",period:"keep"|"withdraw"}`；不接受金额、收款账户、用户 ID 或其他自定义字段。record 仅读上次凭据；check 只向渠道查询，确认全额后会将财务和权益变更一并落账；submit 只为已核对、未退款、未发起的原订单提交全额请求。响应包含本地状态 local、渠道状态 state、上次核对时间 checkedAt、已验证的 charge / refundId、发起时间和可用的逐项 effects；不返回密钥、幂等键或完整商户响应。

`billing.checkout` 和 `billing.renew` 执行成功后返回 `{orderId,order}`。复用待付单时保留原订单报价。后续支付与退款操作只传 `{orderId}`。`billing.order {orderId}` 直接返回本人订单的最新公开字段，订单不存在或归属其他账户均返回 404。订单投影排除支付会话、交易凭证、内部发票编号和返佣明细。扫码期间每 4 秒查询单笔订单，最终状态仍以服务端入账为准。

`GET /api/state` 的 `data` 和 `workspace.read` 均省略 `posts`。个人历史各返回最新 20 条，`hasMore` 按下表的字段名标记是否还有下一页。对应操作接收 `{limit?,offset?}`，默认 20 条，从 0 开始，最多 100 条，按创建时间和编号倒序返回 `{items,total}`。

| 字段 | 只读操作 | 返回内容 |
| --- | --- | --- |
| orders | `my.orders` | 本人订单，与 `billing.order` 使用相同投影 |
| ledger | `my.ledger` | 积分流水，含已到期但尚未落账的扣减 |
| tasks | `my.tasks` | 作品任务和可用结果，排除对话轮次 |
| conversations | `my.conversations` | 本人对话摘要，按最近一轮的创建时间和会话编号倒序 |
| tickets | `my.tickets` | 本页工单及按时间正序排列的完整消息。首屏每单仅附最新 3 条，有更早消息时标记 `hasEarlier: true` |
| notifications | `my.notifications` | 站内通知和已读状态 |
| timeline | `my.timeline` | 个人操作记录 |
| withdrawals | `my.withdrawals` | 本人提现申请及状态 |
| submissions | `my.submissions` | 本人投稿及关联订单编号 |

上述只读操作无需审批或幂等键。个人历史与订单详情仅限当前账户的个人工作区，管理员也遵循相同限制。接口不接受自选用户或工作区编号。令牌需逐项授权，关闭模块后对应操作不可用。

浏览器首屏的 `tasks`、`ledger`、`notifications`、`timeline` 省略重复的 `userId`。作品还省略完成时间及非图片的默认画幅，积分流水省略关联编号，通知仅含编号、标题、时间和已读状态；时间线仅含编号、文字、时间。对应的 `my.*` 操作和 `workspace.read` 返回完整记录。通知正文和时间线的事件类型、关联编号在打开收件箱时读取。

### 对话与令牌

- `my.conversations {limit?,offset?}` 返回 `{items,total}`。每项含 `id、title、turnCount、createdAt、updatedAt`。标题取最早一轮的完整提问，同毫秒按轮次编号升序确定首轮。
- `my.conversation {id,limit?,offset?}` 返回 `{id,title,total,turns}`。从最新一轮算起跳过 `offset` 轮，再将页内轮次按时间和编号升序排列。首次请求省略偏移量，读取更早消息时传入已加载的轮数。不存在或不属于本人的会话返回 404。
- `my.agents {status?,limit?,offset?}` 返回 `{items,total}`，每项包含编号、归属人编号、名称、授权范围、创建时间、过期时间和可选撤销时间。状态可选 `active`、`revoked`、`expired`，已撤销优先。响应不含令牌明文和摘要。浏览器用 `agent.revoke {id}` 撤销令牌，后续请求立即失效。

三项操作均为只读，沿用上述分页范围和工作区限制。令牌需分别获得相应查询权限。

### 作品与生成状态

沙盒图片和视频的 `output` 指向 SVG，音乐指向 WAV。读取媒体须使用本人会话，未登录返回 401，令牌请求返回 403，归属、状态或扩展名不匹配返回 404。媒体使用私有缓存，有效期一小时，按会话隔离。文本直接返回，外部媒体保留 HTTPS 地址。

`ai.finish` 与 `POST /api/ai/run` 的任务结果为 `{taskId,status,pending,error?}`。仅 `succeeded` 表示作品可用。`pending` 表示等待中，`failed` 表示已失败，预占已结算。HTTP 成功也可能携带失败终态，客户端应读取 `status`。

## 读取工作区

在个人中心创建仅含 workspace.read 的访问令牌，将令牌放入当前进程的 TENON_KEY 环境变量。以下示例不会写入业务数据。

```js
const origin = 'http://127.0.0.1:5173'
const response = await fetch(new URL('/api/actions/workspace.read', origin), {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + process.env.TENON_KEY,
    'Content-Type': 'application/json'
  },
  body: '{}'
})
const result = await response.json()
if (!response.ok) throw new Error(result.error)
console.log(result.balance)
```

每次独立写操作都应生成新的 Idempotency-Key，网络重试时沿用原键与请求内容。相同调用身份下，24 小时内复用同一键且参数变更会返回 409。需要预览影响时，使用 X-Preview 头并设为 true。预览不保留事务，产生的编号不能用作后续请求凭证。

## MCP 客户端和服务账户

启用 agents 模块后，在 **访问令牌** 页签发凭据，连接 `POST /api/mcp`。HTTP 与 stdio 均使用[官方 TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)。HTTP 使用 Bearer，客户端协商 JSON / SSE；无状态，不提供跨请求会话。stdio 使用项目内 `node cli/mcp-stdio.mjs`，仅从环境变量 `TENONBOX_SITE`（站点 HTTPS origin，本机允许 HTTP）和 `TENONBOX_TOKEN` 读取配置。它连接该站点的同一套权限与业务接口，不另开数据库。不要把密钥放入 URL、命令参数、代码或提示词中。

- **个人令牌**受其持有者与已选择操作范围限制。**服务账户**由已验证的管理员网页会话签发，用于明确的站点任务，有独立账户编号、名称、期限和凭据。它不具有浏览器登录身份，只能选择站点明确允许委派的运营操作，不获得管理员的个人操作范围。赞助管理员禁用或丧失权限后不会继续享有原权限。
- **轮换**要求账户当前凭据版本。账户编号、原期限及范围不变，旧密钥立即失效，轮换前待处理申请作废。只返还一次新密钥；相同幂等键重试只返回编号和版本，不返回密钥。撤销或到期的服务账户不能轮换复活。默认恢复备份时机器凭据也会被撤销。
- **执行**：发现接口与每次调用分别校验当前权限。MCP 写工具参数显式声明必填 `idempotencyKey` 和可选布尔 `preview`，这些控制字段不会传入业务参数。HTTP 写入可用 `X-Preview: true` 预演；HTTP 或 stdio 均可设置 `tools/call.params._meta.preview = true`。提交时使用 `Idempotency-Key` 或 `_meta.idempotencyKey`；同一申请重试沿用原键。敏感操作只生成待审申请，必须由当前有权的人类在站内确认。
- **交给 Agent 的指南**：本机或已部署站点均提供 `GET /api/agents/SKILL.md`，无需认证，内容不含连接凭据。已连接的 MCP 客户端也可通过 `resources/read` 读取 `tenonbox://guides/agent`。

## 增加业务操作

1. 在 [领域层](../src/domain/index.ts) 注册唯一名称、调用角色、输入约束、读写类型及审批要求。用服务端上下文确定用户、时间和沙盒状态，按记录所有权限定访问。
2. 业务处理器修改本次事务的状态副本。存储层可能遇到竞争并重新执行处理器，外部副作用应通过已提交的任务或通知队列触发。
3. 明确所属模块及其关闭时的访问行为。按需补充公开视图、管理视图和前端状态类型，避免将私有字段序列化到浏览器或工具响应。
4. 检查身份隔离、审批、幂等与并发路径，在 [CLI 清单](../cli/files.mjs) 登记新增源码，并运行 [验收流程](testing.md)。

更多说明见 [身份和运营](platform.md)、[业务流程](domain.md)。

### 站点运行概况

`POST /api/actions/site.health`，输入 `{}`，为管理员或获得此项委托的账号只读返回本站队列计数。启用 Agent 时，同名 MCP 工具复用相同权限，令牌必须具备 `site.health`，其持有人当前仍有权限。无幂等键、审批或外部探测，不返回用户、订单、任务内容、外部编号或凭据。来源站点由连接地址决定；不接受跨站点查询参数。告警的检查范围和调用示例见 [CLI](cli.md)。

## 投稿状态与权限

公开目录只展示已通过的项目。可选的 `cover` 是站内设计的封面编号（none / hills / weave / orbit），不加载外部图片、不接受文件或 HTML。只有项目链接接受 HTTPS 网址。读者不会收到修改意见、订单号、邮箱、作者编号。历史无封面项目继续显示文字。

- 作者：`submission.create {title,url,body,cover?}` 建立一份未付投稿和一笔订单；确认支付后进入 pending。`submission.mine {id}` 只读本人完整记录；列表仍按页。
- 管理员：`submission.review {id,revision,approve,reason?}`。只处理已付且待审的项目；通过即公开（approved）。退回必须说明原因（correction）。旧调用未提供 revision 时仅能处理版本为 0 的首稿；旧版仅传 approve:false 不会退款。
- 作者：`submission.resubmit {id,revision,title,url,body,cover?}` 仅接受本人 correction / withdrawn 的项目，保留原订单、再次待审。变更后的版本未通过之前始终不公开。
- 作者 `submission.withdraw {id,revision}` 或管理员 `submission.unpublish {id,revision,reason}` 可将已公开项目下架（withdrawn）。以上写操作都不触发退款。资金确认退款后，履约处理将项目置为 rejected，不得重新送审。
- 版本由 `reviewVersion` 读取，未设置按 0；每次编辑决策、送审或下架均递增。陈旧页面收到 409 后需重新读取当前稿件。普通用户不能审核他人；管理操作不因有订单读取权限而开放。令牌仍需操作范围，所有投稿写入需本人或有权限管理员审批。

## 多站运维和 IDE 连接

在「访问令牌」页面可复制 Claude Code、Cursor 或 Codex 配置；片段只有本站 URL 和本机环境变量名。每个编辑器启动前设置 TENONBOX_TOKEN。多站同时使用时为每个站点改用唯一变量及 server 名称，避免在错误站点写入。第三方配置格式请见 [Claude Code](https://code.claude.com/docs/en/mcp)、[Cursor](https://cursor.com/docs/mcp)、[Codex](https://developers.openai.com/codex/mcp/)。

CLI 配置文件示例：`{"local":{"origin":"http://127.0.0.1:3000","tokenEnv":"TENONBOX_TOKEN_LOCAL"}}`。通过 `node cli/site-ops.mjs profiles.json local list` 查看实际权限；`call 操作名` 从标准输入读 JSON，对写操作只做预演，正式提交显式追加 `--commit 幂等键`。网络异常不重试，先核实原申请；待审操作仍由人员确认。

服务主体有独立身份与 ID、不具备网页登录方式，其凭据绑定赞助管理员的状态与授权上限。管理界面只显示密钥前缀和最近鉴权时间（最多合并一分钟更新），不回读密钥。旧版尚无独立身份的服务凭据须由已验证的原管理员轮换后才能使用。恢复归档默认撤销令牌。

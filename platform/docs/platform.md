# 账户、授权和运行时

## 本机与生产

开发命令 `npm run dev` 在 127.0.0.1:5173 运行 Start 应用和 API。支持通过环境变量或本机 .env 指定配置。生产命令 `npm run build`、`npm start` 通过 Nitro 提供服务端页面、静态资源及 API，直接读取进程环境变量。仅需本机访问时设置 `NITRO_HOST=127.0.0.1`。容器默认绑定 0.0.0.0:3000 并持久化 /data。对外提供服务时应使用 HTTPS 和固定的 APP_URL。

| 变量 | 作用 |
| --- | --- |
| HOST、PORT | Node 监听地址、端口 |
| TENON_DATA_DIR | SQLite 存储目录，默认 .data，测试可设为 :memory: |
| DATABASE_URL | PostgreSQL 连接串，设置后优先使用，首次运行需有建表权限 |
| TENON_SANDBOX | 显式设为 true 启用本机沙盒。生产和沙盒数据强制隔离 |
| ADMIN_EMAIL | 生产站点所有者邮箱，验证后获得管理员权限 |
| APP_URL | HTTPS 公开根地址，决定邮件、OAuth、支付回跳和同源校验 |
| EMAIL_FROM、EMAIL_REPLY_TO、RESEND_API_KEY | 已验证的发件地址、可选回复地址（默认回退 `product.json` 的 `supportEmail`）与 Resend 密钥 |
| BETTER_AUTH_SECRET、BETTER_AUTH_URL | 必需的正式签名密钥；可选的固定认证原点须与 APP_URL 同源 |
| TENON_REGISTRATION、TENON_BOOTSTRAP_INVITE | open 或 invite；后者仅允许无用户时站点所有者邮箱使用初始邀请码 |
| GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET、GOOGLE_ONE_TAP | Google 登录凭据；正式 HTTPS 且显式启用时可展示 One Tap |
| GITHUB_CLIENT_ID、GITHUB_CLIENT_SECRET | GitHub 登录凭据 |

本机沙盒只用于隔离环境。首个注册用户自动成为管理员，找回密码接口会向调用方直接返回重置链接。不要把沙盒通过代理暴露给其他人。使用独立的 TENON_DATA_DIR 或 DATABASE_URL 切换环境。生产部署不得开启 TENON_SANDBOX。Node 限速以套接字地址为准，经过反向代理的客户端共享代理地址配额，建议在代理层另配限速。

Workers 本机运行 `npm run worker:dev`，使用本机 D1 及沙盒配置。准备正式环境时先为站点创建 D1，将 wrangler.jsonc 内的 database_id 替换为该库编号。在 Workers 变量与密钥中配置 APP_URL、ADMIN_EMAIL、邮件和所需服务商，切勿添加沙盒开关。可用 `npx wrangler deploy --dry-run --outdir .data/worker` 先检查构建绑定，发布命令为 `npm run worker:deploy`。密钥使用 Workers Secrets 或运行时环境变量，避免放入源码、产品配置或公开的 VITE_ 变量。默认后台只展示配置状态，站点所有者可单独启用[后台凭据管理](settings.md)。部分服务支持只读连通性检查，受限密钥可能没有相应读取权限。

## 身份与管理

- 密码长度 10–128，昵称长度 1–60。密码使用随机盐和 6 段串联的 PBKDF2-HMAC-SHA256，每段 100000 轮，兼容 Workers 每次调用限制。线上 Worker 需要验证 CPU 预算。登录 cookie 使用 HttpOnly、SameSite=Lax、HTTPS 下 Secure，14 天后到期，每个用户最多保留 10 个会话。
- 注册和登录成功返回 `{user,previewUrl?}`。本机注册、找回和重发验证邮件会返回 previewUrl，可直接打开。POST /api/auth/resend 需要登录。验证和重置链接有效期 30 分钟，新链接替代同类旧链接，消费后作废。重置密码会撤销全部会话和令牌。生产的管理员邮箱验证要求已登录相同账户，也可通过密码重置完成邮箱确认。邮件不可用时，注册、找回及重发均不签发新链接，也不替换已有链接；此前签发且仍有效的链接可照常使用。生产找回接口不透露账户是否存在、是否停用或服务商请求结果。
- `GET /api/state` 的 `accountMail` 只报告当前有效配置状态：`sandbox` 为本地预览（不发邮件），`configured` 表示已配置 HTTPS 公开根地址、有效格式的发件地址和服务端凭据，`unavailable` 表示不能签发新的账户链接。配置状态和只读连接检查都不代表邮件已送达。邮件不可用时，登录、找回与未验邮账户页面会说明限制，普通登录不受影响。
- OAuth 需设置 APP_URL 和对应的一组凭据，固定回调为 `/api/identity/callback/google` 和 `/api/identity/callback/github`。Better Auth 处理状态与 PKCE，只允许使用提供方已验证的邮箱新建业务账户；Google/GitHub 只用于认证，不持久保存上游令牌。配置入口、密码复核与恢复详见[认证与恢复](identity.md)。若同名账户尚未验邮，请先通过邮箱找回密码。
- 账户权限分为普通用户和管理员。管理员使用 `user.update {id,role?,disabled?}` 调整权限或停用账户，不可修改自己和站点所有者。生产授予管理员前要求用户已验邮。权限变化后需要重新登录和创建令牌。停用账户无法登录。环境指定所有者变更后，旧所有者的环境授权在下一次请求撤销。
- `GET /api/state` 和 `workspace.read` 各返回最近 20 条积分流水、订单、作品、工单、时间线、通知、提现及个人投稿。工单附最新 3 条消息。`hasMore` 标记后续页，`my.tickets` 提供本页完整消息。首屏另取最近 20 个会话的摘要，轮次通过 `my.conversation` 分页读取，已审核展示取最近 50 条。文章通过[公开列表和详情接口](contract.md)按需读取。余额、预占、邀请人数、冻结与可提佣金按全部历史统计。
- 管理员的 `admin` 包含 services、可用时的 settings、roles 和 roleScopes。`data.admin` 与 `admin.read` 返回 plans、funnel 和 overview。funnel 统计注册、成功创作、下单、曾付款的独立用户数。overview.days 按时间升序给出近七日的 date、accounts、orders，空日补零。浏览器传 `offset` 指定当地时间与 UTC 的分钟差，沿用 `Date.getTimezoneOffset()` 的符号，缺省为 UTC。overview 中 tickets、approvals、submissions、withdrawals、deliveries 分别表示未关闭工单、待审批、待审投稿、待提现和投递失败数。
- 全站操作记录经 `audit.list` 分页读取，最近动态使用 `admin.activity`。admin.services 不返回密钥、地址或认证头。管理员可执行 `service.test {id}` 检查支持的只读服务，沙盒禁用此功能。

## Agent 和开放接口

- GET /api/operations 按当前身份和令牌权限过滤操作。GET /api/openapi.json 提供公开业务 Schema，不包括内部系统操作、审批和账户管理。普通用户与管理员均可执行 `agent.create {name,scopes,expiresInDays?}`，scopes 使用具体操作名，至少选择一个。有效期 1–365 天，默认 90 天。令牌明文只在创建成功时返回一次，重试只返回编号。state.agents 仅列出本人最近 20 个令牌，`my.agents` 按状态分页查询本人全部令牌，管理员用 agent.list 分页查询全站令牌。
- 写入 POST /api/actions/{名称} 必须带 Idempotency-Key，使用不超过 128 个字符的随机唯一字符串。幂等结果保留 24 小时，同一身份和同一键携带不同请求内容返回 409。Agent 携带 Authorization: Bearer 令牌。浏览器使用会话 cookie，写入需要同源 Origin 和 application/json。
- 带 X-Preview: true 可以预览业务操作，不写入或提交审批。预览结果里的新编号只用于展示。Agent 对标记为 approval 的操作提交申请。管理员执行 `approval.decide {id,approve}` 时平台重新检查授权与最新状态，批准后在同一事务执行。撤销、过期、角色变更后不允许批准。
- POST /api/mcp 使用无状态 HTTP JSON-RPC，支持 initialize、notifications/initialized、ping、tools/list 和 tools/call。工具名与操作名相同，标准客户端将 idempotencyKey 和可选的 preview 放入工具参数。也兼容 HTTP Idempotency-Key、X-Preview 或 params._meta；不同位置的幂等键须一致，任一预览标志为 true 都只做预演。GET /api/state 仅浏览器可用，Agent 读取个人视图请使用 workspace.read。

## 外部通知

通知默认关闭，沙盒不投递。Node 和 Workers 使用相同变量。只有配置相应目标后才会在业务提交时记录投递任务。

| 渠道 | 配置 |
| --- | --- |
| 签名 Webhook | NOTIFY_WEBHOOK_URL 为可信 HTTPS 地址，NOTIFY_SECRET 使用高熵随机密钥 |
| 飞书 | FEISHU_WEBHOOK_URL 为 open.feishu.cn 群机器人地址；开启签名校验时设置 FEISHU_SIGNING_SECRET |
| 国际版 Lark | LARK_WEBHOOK_URL 为 open.larksuite.com 群机器人地址；开启签名校验时设置 LARK_SIGNING_SECRET |
| 企业微信 | WECOM_WEBHOOK_URL 为群机器人完整地址 |
| Telegram | TELEGRAM_BOT_TOKEN 和 TELEGRAM_CHAT_ID |

业务变更与通知在同一事务提交。支持注册、创建及回复工单、代理请求待审批、提现申请、展示投稿、支付和退款。预览和事务回滚不产生通知。每个事件有一个稳定的 eventId，每个渠道各有自己的投递记录。

Webhook 正文仍为 `{eventId,eventType,workspaceId,aggregateId,occurredAt,version:1}`。workspaceId 是实体所有者的个人工作区，aggregateId 是实体编号，occurredAt 是事件发生时的 Unix 毫秒。升级前空载荷任务继续使用 `{id,operation,createdAt}`。签名正文不含金额、账号详情或工单内容。

群机器人按事件显示订单金额、币种、后台编号、支付渠道或回复人角色等可用信息；不会转发姓名、邮箱、聊天正文、提现账户、审批输入或凭据。只有配置了有效 HTTPS APP_URL 才显示固定的本站后台入口，打开后仍需相应权限。语言默认英文，用 NOTIFY_LOCALE 设置默认语言，或用 LARK_LOCALE、FEISHU_LOCALE、WECOM_LOCALE、TELEGRAM_LOCALE 分别覆盖。支持 en/en-US、zh/zh-CN；无效覆盖值回退到默认语言。已有投递不会补采历史金额或个人信息。

启用后台凭据管理时，站点所有者可用密码热配 Lark、飞书各自的地址、签名密钥和语言；部署环境指定的值始终只读。签名按[自定义机器人协议](https://open.larksuite.com/document/uAjLw4CM/ukTMukTMukTM/bot-v3/use-custom-bots-in-a-group)使用投递时的 Unix 秒数，重试时重新生成；国际版与飞书不共用密钥。

后台的「检查服务」区分只读 API 响应与本地配置检查：Stripe、Creem、OpenAI、Gemini、Replicate、Kie 和 Resend 使用渠道固定 HTTPS 地址，不跟随重定向。私有工单、公开内容及头像存储通过当前适配器读取不存在的随机对象；Telegram 仅查询机器人身份（不验证群组写权限）。AI 产物存储、OAuth、其他支付和通知渠道仅核对配置，不会试扣款、生成作品、发送群消息或写入桶。账户密钥草稿可单独检查，不自动保存，不会把新密钥写入日志。只读成功不能证明写权限或实际送达。

接收方用 NOTIFY_SECRET 对 `X-Tenon-Timestamp + "." + 原始请求体` 计算 HMAC-SHA256，取小写十六进制，前缀 `sha256=`，与 X-Tenon-Signature 恒时比较。时间戳单位为秒，建议拒绝超过五分钟的请求，并按 eventId 去重，旧格式使用 id。

提交成功后立即唤醒同一个领取器；不等待外部网络返回。Workers 通过请求的 waitUntil 保持后台任务。唤醒失败、进程退出或平台超时不会撤销业务变更；定时任务继续领取已到期记录。Node 每 15 秒检查一次，Workers 使用每分钟一次的 Cron Trigger。每次批量领取最多 4 条，租约 60 秒，异常退出后其他实例可以接续。交付语义为至少一次，外部系统接收成功后本进程未完成回写可能导致重复。失败按 1、2、4、8 分钟退避，五次失败后由管理员检查配置并执行 `delivery.retry {id}`。后台可查看失败原因和待重试任务，保留最近 100 条已送达记录。更换渠道账户前应检查未投递任务，重试使用当前配置。

## 存储规模

SQLite、PostgreSQL、D1 和 Turso 采用相同的关系表结构。业务变更、幂等结果、审计和通知任务在同一事务或 D1 原子批次内提交。限流计数独立存放。注册时自动建立个人工作区，HTTP 调用无需提供工作区编号。变更 ADMIN_EMAIL 后，旧所有者的会话、验证码、令牌和权限组授权会在下一次请求时撤销。定时任务清理过期凭据，生产环境按工作区处理超时任务。详见[数据库与加密备份](databases.md)。

### 账户邮件重发

重发使用待确认记录。邮件服务接受后才替换先前链接；请求超时、拒绝或配置不全不会撤销之前仍有效的链接。消费一个链接会使同一账户所有待处理链接失效，包括投递中的请求。邮件服务接受不等于送达；公开找回密码接口始终返回相同确认，已登录的邮箱验证可提示本次签发失败。沙盒仍只显示本地预览。

### Outbox 渠道模板

飞书使用[自定义机器人的 post 富文本](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot)，企业微信使用[群机器人 Markdown](https://cloud.tencent.com/document/product/1813/130774)，Telegram 使用 [Bot API 的 HTML 格式](https://core.telegram.org/bots/api#formatting-options)。标题、出账金额和本地时间线编号使用服务端模板；固定的管理页链接只取自配置的 HTTPS 站点域名。工单正文、邮件、密钥不进入通知。普通签名 Webhook 保持原来的 JSON 协议。模板是中英文内置文案，不执行运营人员输入的代码或表达式。

### 双语事务邮件与客服回复

站点页面选择语言，浏览器请求优先发送 `X-Tenon-Language: en|zh`；同源页面来源和 `Accept-Language` 是后备。两者都没有的旧 API 客户端保留中文。验证、找回邮件及链接跟随请求语言。后台客服回复只通知仍启用、已验证邮箱的工单所有者，使用该账户最近一次提交工单时的语言，旧账户无记录时用英文。提醒信不包含工单标题、正文、附件或客户邮箱以外的业务数据。通知按事务提交后投递，失败可重试；渠道受理不代表送达。未确认回执时仍可能重复收到提醒。

正式环境需要有效的 HTTPS 站点根地址与 `EMAIL_FROM`。可选 `EMAIL_REPLY_TO` 设置事务邮件回复地址，未配置时默认回退到 `src/product.json` 中的公开 `supportEmail`（同时展示在页脚）。Resend 使用 `RESEND_API_KEY`；Worker 可在自己的配置中加入 `"send_email":[{"name":"EMAIL"}]` 并把 `EMAIL_PROVIDER` 设为 `cloudflare`。先在提供商验证发信域并开通发送服务；只配置 Email Routing 不等于能向站点用户发事务邮件。配置了绑定时默认选择 Cloudflare；显式选定服务不可用时不自动换渠道。验证、找回与客服信均含品牌 HTML 与纯文本。不要把真实收件人、邮件令牌或服务密钥写入日志或回归用例。

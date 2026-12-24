# 站点设置与服务凭据

## 站点设置

已验证的站点管理员可在「管理后台 → 站点设置」修改页面上的站名、中文别名、访客初始主题、搜索引擎的默认语言版本、中英文公告和后台列表每页条数。修改不需要重启或重新部署。项目生成时的品牌是初始值，其余默认值为浅色、英文备用链接、不公开公告、每页 10 条。只保存偏离项目默认值的设置。「填入项目默认值」只改表单，点击保存才会生效。

访客选择的主题优先。语言选项作用于页面及 sitemap 的 `hreflang="x-default"`，不会更改中文和英文的地址。站名影响网页显示、网页元数据及 llms.txt；邮件发件身份、下载文件和打包时生成的标识/分享图仍由部署方管理。公告只接受单行纯文本，选择公开且两个语言都填写后再保存即可发布；改为不公开后访客无法从页面或 API 读取草稿。正在打开的旧页面可能保留此前已公开的内容。如果库中这条显示设置损坏，页面会回到项目默认值、隐藏公告；后台拒绝覆盖损坏记录，需从备份核对恢复。

`GET /api/admin/site-presentation` 返回当前版本、可编辑值和项目默认值。使用同源浏览器会话发送 `POST`，仅接受 `{revision, values}`。每次修改在同一事务内比较版本、保存新值并记录操作人及改动字段名。若返回 409，先复制想保留的文字，再载入最新值。无变化的保存不产生新版本。正式站点要求 HTTPS。该接口不接受 API 令牌，不对 MCP 开放，权限组成员不能管理此设置。

站点身份、APP_URL、数据库连接、OAuth 回调原点及主密钥由部署环境决定。Google/GitHub 的客户端 ID、客户端密钥和 One Tap 开关可单独委托给下述凭据管理。公共页面只接收显示字段、可用登录方式、注册策略和启用 One Tap 所必需的公开 Google 客户端 ID。此页不能更改回调或外部请求的目标，也不会公开后台分页选项或凭据。

## 后台凭据管理

此功能默认关闭，仅面向正式部署的站点所有者。普通管理员、权限组、API 令牌和 MCP 都没有配置权限。沙盒不开放此入口。设置、替换和删除均要求重新验证当前账户密码。

## 启用

1. 用部署环境配置 HTTPS 的 APP_URL、ADMIN_EMAIL 和发信服务。先完成所有者邮箱验证，并确认账户已设置密码。仅通过 OAuth 登录的账户可先使用邮件重置流程设置密码。
2. 生成独立的 32 字节随机密钥，以 64 个十六进制字符保存为 TENON_SETTINGS_KEY。请使用安全的密钥生成和托管工具。不要复用数据库密码、备份口令或任何服务商令牌，也不要将它写进源码、公开配置、前端变量或日志。所有运行实例应使用同一密钥。
3. 在运行环境设置 TENON_SETTINGS_ENABLED=true，确保 TENON_SANDBOX 未开启。Node 及框架适配器使用服务进程环境，Workers 使用后台变量和 Secrets。部署后由站点所有者登录管理后台的凭据设置页。
4. 每次只保存一个字段。凭据值需为 8–2048 个可见 ASCII 字符，不能包含空格或换行；群机器人 URL 只接受各区域固定主机和路径，语言只接受 en/en-US/zh/zh-CN；`GOOGLE_ONE_TAP` 只接受小写 `true` 或 `false`。已存在于部署环境的同名变量始终优先且锁定，包括显式设置为空的变量。若需改用数据库保存，先评估停机影响，备妥原凭据，再从所有实例移除对应环境变量。

## 支持范围

| 服务 | 允许修改的字段 |
| --- | --- |
| Stripe | STRIPE_SECRET_KEY、STRIPE_WEBHOOK_SECRET |
| Creem | CREEM_API_KEY、CREEM_WEBHOOK_SECRET |
| PayPal | PAYPAL_CLIENT_ID、PAYPAL_CLIENT_SECRET、PAYPAL_WEBHOOK_ID |
| Gemini | GEMINI_API_KEY |
| OpenAI | OPENAI_API_KEY |
| Replicate | REPLICATE_API_TOKEN |
| fal、Kie | FAL_KEY、KIE_API_KEY |
| Google、GitHub OAuth | GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET、GITHUB_CLIENT_ID、GITHUB_CLIENT_SECRET |
| Google One Tap | GOOGLE_ONE_TAP |
| Resend | RESEND_API_KEY |
| 飞书、Lark | FEISHU_WEBHOOK_URL / LARK_WEBHOOK_URL，对应区域的 *_SIGNING_SECRET、*_LOCALE |

页面按产品启用的功能筛选字段。部署指定了 OPENAI_BASE_URL 时，OpenAI 凭据不在后台开放，已加密的数据库值也不会发往该地址。不接受自定义身份提供商或回调目标。Google/GitHub 登录需成对配置 ID 和密钥，回调由可信站点原点固定为 /api/identity/callback/google 或 /api/identity/callback/github。仅当正式 HTTPS 站点配置了 Google 且显式启用 One Tap 时才向前台提供 Google 客户端 ID，客户端密钥从不回显。数据库、认证签名主密钥、站点所有者、邀请注册策略、发信地址、支付测试开关、人民币收款配置、除白名单群机器人以外的服务地址和存储桶仍由部署环境管理。详见 [认证与恢复](identity.md)。商品映射、模型版本、结果存储等前置条件详见 [服务商配置](providers.md)。

## 安全与恢复

- POST /api/admin/settings 只接受 HTTPS 同源浏览器会话、application/json 和 Idempotency-Key。设置请求字段为 id、value、password，删除请求字段为 id、remove=true、password。成功只返回 `{"ok":true}`。重试同一修改复用原幂等键。10 分钟固定窗口内最多尝试 15 次。
- POST /api/admin/settings/test 使用同一所有者验证和密码限流，接收单个未保存的 id/value/password。检查可用的只读端点；不能安全联网检查的字段仅验证格式。返回结果不包含输入值，不写入凭据或业务审计。UI 的「验证并保存」是独立操作。
- 数据库使用带独立随机 96 位 nonce 的 AES-256-GCM，字段标识参与认证。HKDF-SHA256 分别派生加密密钥和幂等认证密钥。幂等记录保存带密钥的摘要，审计只记录操作者、字段名、操作和时间。后台返回配置来源及是否已配置，不提供明文查看或下载。仍需禁止上游网关、APM 或调试工具记录请求体。
- 启用后，服务端在相关请求开始时读取凭据快照。更改提交后对后续请求生效，不会影响已经发出的请求。多个字段属于不同的事务，切换支付账户或回调密钥前请安排维护窗口，避免不匹配的配置处理未结订单。
- 开启时若主密钥格式错误或密文认证失败，相关请求返回 503，不会回退使用陈旧配置。请暂停流量并恢复正确的主密钥和数据库快照。紧急情况下可禁用开关并使用部署环境凭据，数据库中的加密字段仍会保留。移除环境变量后旧数据库值可能重新生效。
- 主密钥与加密快照应分开备份。旋转主密钥前，需确保可从各服务商重新取得或重新签发凭据。在旧密钥仍可用时逐项移除数据库中的凭据，再在所有实例同步更换主密钥并重新录入。当前版本没有自动重新加密命令。遗失主密钥无法从密文恢复原值。

### 访客外观、公开入口与可选服务

已验证的站点管理员可在「站点外观」分别选择朱红/钴蓝/林绿、字号、字体、系统深浅色与桌面侧栏。访客显式选择的主题优先。管理入口与原有数据不因隐藏公开功能而丢失；博客/案例与项目目录同步从匿名读取、导航、站点地图和 SSR 移除。隐藏对话页/API 浏览器不会吊销服务账号或中断后台任务。

第三方服务只接受公开标识（不能粘贴脚本、私钥或服务令牌）。Plausible 的自托管地址必须是公开 HTTPS **origin**，另填统计域名。Tawk 填直接聊天网址末尾的 `property/widget`；Crisp 填 Website ID。访客可以分别授权或拒绝每项服务，所有服务默认关闭。更换任意服务标识后重新征求选择，选择保留最多 180 天。浏览器禁用存储时只对当前页面有效。隐私设置可随时撤销；撤销不删除供应商已经收到的数据或另开的聊天窗口。

- Plausible 只发送匿名公开页面的汇总路径；不传查询、片段、账户、介绍页 slug 或来源网址。
- GA4、Clarity、AdSense 仅在匿名营销页（`/welcome` 及其首页别名，无查询或片段）加载，离开时销毁整个页面，不与账户、支付、创作或后台页面共用第三方脚本上下文。Clarity 需另行同意会话回放；GA4 不启用广告信号。不要在营销页嵌入私人表单。配置 CSP 的部署须自行核准供应商端点，不要开放通配域名。
- 配置 AdSense 的公开发布商 ID 后，`/ads.txt` 才返回此发布商的声明；这不代表加载广告。启用广告时，还要部署与 Google 认证名单核对过的 TCF CMP 并填写其数字 ID；只有当前 CMP 匹配、状态和适用地区已知、访客同意才加载。GDPR 适用时还要有 Google 及相应用途的明确授权。未部署 CMP 不会触发广告请求。站点弹窗不是认证 CMP，也不保证符合每个地区的法律、广告或告知要求。
- 客服只有在访客同意相应渠道且主动打开时才连接。没有安装、购买或发送真实供应商数据的要求；测试使用拦截的合成响应。部署前需在获准的测试站点核对服务后台实际接收、隐私声明、保留期、CMP 合规配置和可撤回路径。

参考：[Google GA4 手动 page_view](https://developers.google.com/analytics/devguides/collection/ga4/views)、[Clarity ConsentV2](https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-consent-api-v2)、[Google 对发布商的 CMP 要求](https://support.google.com/adsense/answer/13554116)、[Tawk 直接聊天链接](https://help.tawk.to/article/direct-chat-link)。

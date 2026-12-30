# MarkGleam 部署指南

一个 Worker 同时提供编辑器、用户账户、管理后台和 API。生产数据库使用独立的 Cloudflare D1。公开地址为 `https://markgleam.com`，应用占用域名根目录。

[静态页面生成脚本](../scripts/generate-static-pages.mjs) 在构建时输出 42 个中英日页面。首页和定价页的邀请归因由 Worker 处理。各类页面的首屏和交互分工如下。

| 页面 | 首屏 HTML | 浏览器接管后 |
| --- | --- | --- |
| 首页与工具 | 输出对应语言的导航、工具说明和工作区布局。禁用脚本时可阅读步骤、限制与示例 | 恢复本地草稿和工具设置后挂载编辑器，按内容加载公式、代码高亮和图表组件 |
| 定价 | 使用正式定价组件生成卡片。Worker 读取匿名目录，同步更新可见金额、售价标记、停售提示和 JSON-LD，响应使用 `no-store` | React 复用现有 DOM。账号接口返回后，以该快照展示个人权益、订单和结账入口 |
| 隐私、条款和退款 | 使用政策组件生成导航与完整正文 | React 接管语言切换，隐私页单独读取此浏览器的设置 |
| 账户、帮助与后台 | TanStack Start 按请求服务端渲染 | 后续导航按当前会话加载数据 |

首屏报价只用于展示。目录下架或读取失败时移除构建价格和结构化报价。修改定价卡片标记时同步检查 [Worker 报价处理](../saas/src/platform/editor.server.ts) 和[静态页面校验](../scripts/test-static-pages.mjs)。前端分包由 Vite 清单生成预加载链接，发布时使用完整合并产物。

## 1. 本机验证

用根锁文件执行 `npm ci`。本机开发执行 `npm run dev`，编辑器与账户在 `http://127.0.0.1:5173` 共用登录会话。首次运行不需要环境文件。沙盒使用 `saas/.data/sandbox` 下的 SQLite，第一位用户有管理权，登录弹窗显示本机验证码，支付按钮执行模拟入账。

```sh
npm run doctor
npm run worker:dry-run
npm run test:worker
npm run worker:dev
```

本地 Worker 创建独立的 D1 沙盒。不要在这个沙盒里应用生产迁移。要验证生产 SQL，请使用一次性的本地目录，例如在项目根目录执行以下命令。

```sh
npx wrangler d1 migrations apply DB --local --persist-to .data/migration-test --config saas/.output-worker/server/wrangler.json
npx wrangler d1 migrations list DB --local --persist-to .data/migration-test --config saas/.output-worker/server/wrangler.json
```

已应用的版本会由 Wrangler 跳过。[测试清单](release-quality-audit.md)说明了如何验证签名通知、订单归属、退款和三种浏览器。

本机用两个浏览器上下文分别登录。管理员在 [商品](http://127.0.0.1:5173/zh/admin/catalog) 修改售价，买家刷新定价页后模拟购买。管理员从 [订单](http://127.0.0.1:5173/zh/admin/orders) 退款，买家在 [订单记录](http://127.0.0.1:5173/zh/settings/payments) 复查。首次登录前，先确认当前站点是本机沙盒。线上不会向浏览器返回验证码，也不会把首位注册用户自动设为管理员。

## 2. 新建生产资源

- 创建名为 `markgleam-saas` 的空白 D1。依次执行[初始迁移](../saas/migrations/0001_markgleam.sql)、[云端预设迁移](../saas/migrations/0002_presets.sql)和[永久会员赠送迁移](../saas/migrations/0003_lifetime_gifts.sql)。生产请求只核验数据库结构。首次部署无需导入旧数据。
- 使用 [saas/wrangler.jsonc](../saas/wrangler.jsonc) 中的 Worker 名、DB 绑定、兼容日期和每分钟 Cron。数据库编号为全零占位。构建时传入生产环境的 `MARKGLEAM_D1_ID`，生成配置位于 `saas/.output-worker/server/wrangler.json`。每次构建都会覆盖生成配置。
- 为 Worker 设置公开变量和 Secrets。名称见[配置清单](../.dev.vars.example)。确保 `TENON_SANDBOX=false`，初次上线建议设置 `TENON_SALES_PAUSED=true`。任何密钥都应独立生成并保存在平台托管的 Secrets 中。
- 先在预发布环境验证，再把公开域名关联到生产 Worker。核对同域名下是否有其他 Pages、Worker 路由或重定向规则。不要让 CDN 缓存 `/api/*`、`/_serverFn/*`、登录、账户、后台及含身份或 Cookie 的响应。

| 设置 | 用途 |
| --- | --- |
| `APP_URL` | HTTPS 站点根地址，正式站使用 `https://markgleam.com`。如同时配置 `BETTER_AUTH_URL`，两者必须同源 |
| `BETTER_AUTH_SECRET` | 独立随机的长期认证密钥，至少 32 个字符。预发布、生产分别保管 |
| `ADMIN_EMAIL` | 首位生产所有者的邮箱，验证邮箱后才有管理权。登录后台前检查邮箱投递。后台凭据管理还要求账户密码 |
| `EMAIL_FROM`、`RESEND_API_KEY` | 使用已验证发件域名发送验证码、验证链接和重置邮件。也可选择 Cloudflare Email 绑定。邮箱验证码默认开启，发信不可用时隐藏 |
| `EMAIL_REPLY_TO` | 默认使用 `support@markgleam.com`。Resend 发信人使用 `MarkGleam <noreply@markgleam.com>` |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | Google 登录，回调 `/api/identity/callback/google` |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET` | GitHub 登录，回调 `/api/identity/callback/github` |
| `TENON_SALES_PAUSED` | 设为 `true` 时停止新购，继续展示已上架商品的价格、PRO 预览和原有权益。已发起的交易和退款仍可处理 |
| `PAYMENT_TEST_MODE` | Creem 测试环境为 `true`，正式收款为 `false`。两套环境分别使用独立的数据库、商品、密钥和回调地址 |
| `CREEM_API_KEY`、`CREEM_WEBHOOK_SECRET` | 存入 Worker Secrets，二者须来自同一商户环境 |
| `CREEM_PRODUCTS` | JSON 字符串，例如 `{"pro-lifetime":"prod_实际编号"}`，商品编号须与当前环境对应 |
| `TENON_SETTINGS_ENABLED`、`TENON_SETTINGS_KEY` | 可选的后台凭据管理。密钥是 32 字节独立随机数的 64 位十六进制表示。备份密钥后再开启 |
| `TENON_CLOUDFLARE_ADMIN` | 可选的后台资源授权面板。直接使用 D1、Workers 或部署变量无需开启 |

OAuth 在服务商后台登记完整 HTTPS 回调地址。验证码五分钟有效，重发有冷却，验证成功立即失效。按源地址限制 `/api/auth/otp/send`、`/api/auth/otp/verify` 的异常流量。需要设置首个密码时，用经过验证的邮箱完成找回流程。

在 Resend 验证根域名 `markgleam.com`，检查 SPF、DKIM、DMARC 和收件 MX。为 `support@markgleam.com` 配置收信、回复与 `email.received` 提醒，检查当前收发配额。分别验证 Gmail、QQ、163 的验证码收取与回复地址。

### 云端预设

- 现有 D1 也要先应用 `0002_presets.sql`。只需安装一次。数据库存储样式和图片索引，背景图与头像存入私有对象存储。
- 为预设图片创建私有 R2 桶，关闭公开访问。构建时传入桶名 `MARKGLEAM_PRESET_BUCKET`，手动发布工作流从 production 环境的同名变量读取。确认生成配置中有 `PRESET_FILES` 绑定，预发布和正式环境使用独立资源。也可沿用已配置的私有 `TICKET_FILES` 桶，图片位于 `${mode}/presets` 前缀。更换绑定前先迁移已有对象。
- 未配置图片存储时只能保存不带图片的云端预设。开售前用测试账号在另一浏览器验证含头像和背景图的预设可以恢复。每账号 20 套预设、20 张图片，图片共 15 MB。单张背景图上限 1.5 MB，头像上限 256 KB。
- 样式与图片通过同一保存请求提交。数据库备份只包含预设和图片索引。恢复演练须同时使用配套的私有对象备份，并核对图片的长度、摘要和可读性。数据库和对象存储无法一起回滚，遇到「私有文件清理失败」日志或提交状态未知时，先核对对象引用再处理残留文件。

## 3. 价格、结账与售后

[产品配置](../saas/src/product.json) 指定买断商品 `pro-lifetime`，三个语言版本共用 USD 15 首发价、USD 29 参考价。价格单位为美分。初始化后，在后台「商品」中改价或下架，已有待付单按原金额续付。不要修改本地商品编号。促销码在定价页先核价再下单，会员兑换码在「账户 → 兑换码」领取。

正式站首次上线供审核时，保持商品上架、公开注册、`TENON_SALES_PAUSED=true`，不填测试商户凭据。核对 `/api/access` 返回正式模式、公开注册、停售、空的 `checkouts` 和正确的美元报价。检查三语定价页在启用和禁用脚本时都显示价格与停售说明，结构化数据标为 `OutOfStock`。同时检查服务条款、隐私政策、退款政策与客服邮箱。以下开售步骤需要单独授权。

1. 在 Creem 建立一次性 USD 商品，启用动态价格，关闭商户端额外折扣。仅 Creem 可创建正式收银台。不要配置 `CNY_PRICES` 或直连收款凭据。
2. Webhook 地址为 `https://markgleam.com/api/payments/creem/webhook`，订阅 `checkout.completed` 和 `refund.created`，原样转发请求正文与 `creem-signature`。在预发布地址使用独立测试商户配置。先核对发信、授权和回调，再在预发布站开放测试下单。
3. 在中文、英文、日文定价页测试购买。核对商品、美元报价、已验证邮箱、税费、最终扣款币种和回跳语言。回跳参数只用于定位，权益取自 `/api/access`。在地址栏追加 `checkout` 不能开通 PRO。
4. 未绑定收银台的待付单可在本站取消。已绑定的 Creem 会话须查证过期后才释放，付款处理中只能查单。暂停销售时仍需保留原商户凭据，接收在途收款、退款并允许复查。
5. 在后台查单并全额退款，确认对应订单撤权，其他赠送、试用、兑换的有效期不受影响。部分退款保留权益。核销依据是订单换汇快照和交易币种的含税实付金额。退款请求超时时先查原交易，切勿重复发起退款。
6. 依照[退款政策](https://markgleam.com/refund-policy/)受理首次购买后 14 天内的全额退款申请。客服通过工单及 `support@markgleam.com` 接收订单号或付款凭证，避免收集卡号、密码、验证码或文稿。拒付和争议在商户后台处理。

若订单详情提示 Creem 可用余额不足，本单 PRO 继续有效。待结算金额释放后，先核对[可用余额](https://www.creem.io/dashboard/balances)和[原交易](https://www.creem.io/dashboard/payments)，确认没有已完成或在途退款且余额充足，再在 Creem 后台办理。本站不会自动重发退款。回到订单详情点击「向 Creem 核对」，或等待签名通知确认全退。结果未知时先核对原交易，必要时向 Creem 支持提供详情中显示的追踪号。

启用收款前可在具备生产配置的受控终端执行 `npm run doctor -- --production`。该命令只核对配置，不连接真实商户。切换生产时同时更换商户密钥、商品映射和通知地址，确认 `PAYMENT_TEST_MODE=false` 后再设置 `TENON_SALES_PAUSED=false`。

## 4. 发布和回滚

`0003_lifetime_gifts.sql` 会重建会员表，保留历史赠送和兑换的到期日。新版 Worker 上线后再发放永久会员，旧版无法识别没有到期日的赠送。

[GitHub Actions](../.github/workflows/verify.yml) 在推送和拉取请求时只验证。生产发布需从 `main` 手动运行工作流并勾选 `deploy`。使用名为 `production` 的 GitHub Environment，配置变量 `MARKGLEAM_D1_ID` 和密钥 `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_TOKEN`。API Token 只授予目标账户必要的 Worker 发布及 D1 迁移权限。发布前核对 Cloudflare 中已有的用户身份、邮件与收款配置。构建不会自动上传这些密钥。

手动发布时，先设置 `MARKGLEAM_D1_ID` 和部署所需的授权，核对目标账户与绑定。已投入使用的数据库应先建立恢复点。以下最后两条命令修改远端环境。

```sh
npm ci
npm run build
npx wrangler d1 migrations list DB --remote --config saas/.output-worker/server/wrangler.json
npx wrangler d1 migrations apply DB --remote --config saas/.output-worker/server/wrangler.json
npx wrangler deploy --keep-vars --config saas/.output-worker/server/wrangler.json
```

发布后用匿名、普通用户和所有者分别核对访问范围。验证账户页、付款回跳、实际验证码送达和商户账务。确认完成后再开启收款。若遇异常，先停卖并保留回调和查单通道。记录 Worker 版本、配置、迁移历史和 D1 恢复点。代码回滚前先核对数据库兼容性，任何数据恢复都应先在独立库试验并核对新增订单与回执。

## 5. 注册策略和登录排查

| 环境 | 注册策略 | 收款 |
| --- | --- | --- |
| 本机沙盒 | 默认 `open`，可用临时库测试 `invite` | 仅模拟 |
| 预发 `markgleam-preview` | `TENON_REGISTRATION=invite` | `TENON_SALES_PAUSED=true` |
| 正式 `markgleam` | `TENON_REGISTRATION=open` 或不设置 | 按第 3 节独立验收后开启 |

注册策略、管理员邮箱和开售开关彼此独立。预发只允许新用户凭邀请创建账户。已有账户无需再次填写。空库引导码只适用于与 `ADMIN_EMAIL` 匹配的邮箱，首个账户开通后失效。后续测试人员使用管理员签发的独立邀请码。正式站使用独立 D1 和凭据，不复制预发的引导码。不要把邀请码写在链接、截图或日志中。

编辑器通过 `/api/access` 的 `registration` 判断是否展示邀请码输入框。首次使用 Google 或 GitHub 时先填写邀请码再点授权。应用向 `POST /api/auth/invitation` 提交邀请码，校验成功后由本站 HttpOnly Cookie 暂存 10 分钟，账户创建时再核对一次。邮箱验证码登录可在原验证码有效期内补填邀请。

管理员排查时先确认当前域名的 `/api/access` 中 `user`、`registration`、`oauth` 和 `salesPaused`。遇到授权取消可重新发起，提示缺少邀请时核对当前邮箱与有效名额。若提示无法确认会话，检查站点 Cookie、OAuth 回调与 `APP_URL` 是否一致。跳转地址不携带登录凭据。预发单独部署，禁止使用正式环境的发布任务替代。

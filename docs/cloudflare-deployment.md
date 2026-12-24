# MarkGleam 部署与上线验收

MarkGleam 由一个 Cloudflare Worker、静态资源和一套 D1 提供服务。编辑器、工具页和三语政策页使用项目根目录的 Vite 构建。账户、后台、OAuth、邮件、订单、会员、工单和推广使用 [TenonBox 实例](../platform/src/product.json)。两部分共享域名和 Cookie。文稿、导出素材和预设仍保存在浏览器。

## 1. 在本机走完一笔订单

在仓库根目录使用 Node.js 22.22+（22 LTS）或 24.12+。

```sh
npm run setup
npm run dev
```

打开 [编辑器](http://127.0.0.1:5173/) 或 [中文后台](http://127.0.0.1:5173/zh/admin)。首次启动会构建 TenonBox 服务。编辑器支持热更新，修改平台代码或产品配置后使用 `npm run dev -- --rebuild`。开发库位于 `platform/.data/dev`。关闭服务后再换端口或运行完整验收。

1. 在编辑器点登录，填写测试邮箱。本机沙盒在弹窗内显示一次性验证码。空库的首位用户自动成为沙盒管理员。
2. 从账户菜单进入管理后台，在「商品」中查看 PRO。初始价 USD 15，常规参考价 USD 29。修改目录美元价格后刷新定价页，不需要重新构建。已创建的订单保留原报价。
3. 用另一个浏览器上下文注册买家，分别访问 `/pricing/`、`/en/pricing/`、`/ja/pricing/`，确认报价一致。选择模拟购买并返回编辑器验证 PRO 导出、品牌署名和预设。
4. 在管理员「订单」中找到买家订单，确认退款。回到买家页面刷新，检查永久版失效。再通过「用户」赠送限时 PRO，创建会员兑换码并在买家的「订单与兑换码」中领取。检查有效期叠加和单笔撤销。
5. 买家从「客服工单」提问，管理员在「工单」中回复。在「用户」搜索完整邮箱，可查看会员状态、订单和时间线。停用用户后，原会话应失效。推广与佣金、角色、审批、审计、站点设置、服务和通知投递在相应后台菜单。

本机沙盒禁止联系真实商户。生产环境的管理员由已验证的 `ADMIN_EMAIL` 指定，不采用首位用户规则。

## 2. 打包与自动验收

```sh
npm run platform:verify
npm run typecheck:platform
npm run lint
npm test
npm run test:platform
npm run test:merchant
npm run build
npm run deploy:dry
npx playwright install chromium
npm run test:e2e -- --project=chromium
npm run test:integration
```

- `test:platform` 使用 TenonBox 标准商品和多渠道样本，按已启用模块运行。产品本身的配置由 `test:merchant` 和 `test:integration` 验证。
- `test:merchant` 使用实际商品配置、临时 D1 和正式模式业务规则，替换 Resend 和 Creem 的网络响应，覆盖验证码、渠道限制、跨币种全退和通知乱序。
- `test:integration` 在独立本机 Worker 和 D1 中跑管理员与买家两个浏览器会话。可用 `MARKGLEAM_NODE_TEST=1 npm run test:integration` 另验 Node 开发服务。已安装本机 Chrome 时可设 `PLAYWRIGHT_CHANNEL=chrome`。
- `npm run build` 校验静态页，生成平台 Worker，再装配为 `platform/.output-worker/server/wrangler.json`。只部署此配置。单独上传 `dist/` 会缺少账户 API 和运营后台。
- `npm run preview` 在本机用完整 Worker 和沙盒 D1 预演。不要在可被公网访问的环境开启 `TENON_SANDBOX`。

## 3. 生产资源与绑定

1. 在 Cloudflare 创建全新的 D1，名称 `markgleam`，绑定名 `DB`。将数据库 UUID 作为构建环境变量 `MARKGLEAM_D1_ID`。首次连接时由 TenonBox 的 D1 初始化和迁移程序创建数据结构，拒绝混用沙盒与正式库。无需运行旧站 SQL。后续升级前使用 D1 Time Travel 或导出保留恢复点。
2. 部署目标为 `markgleam` Worker。构建时自动保留 `ASSETS` 和每分钟一次的定时任务。工单附件、头像需要额外的私有 R2 桶时，在部署配置中加入 `TICKET_FILES`，禁止公开访问。详见 [TenonBox 部署指南](../platform/docs/deployment.md)。
3. 准备独立的预发布域名、D1 和商户测试凭据。预发布与生产各自使用独立 Worker 名、部署配置和认证回调。下文的默认发布命令指向生产 Worker。
4. 在 Cloudflare 控制台管理运行时变量与 Secrets。首次创建 Worker 时先通过受限测试入口完成配置。在验证通过前保留原静态站的域名指向。

| 变量 | 用途 |
| --- | --- |
| `APP_URL` | 正式站填写 `https://markgleam.com`，不带路径。如额外设置 `BETTER_AUTH_URL`，两者须同源 |
| `BETTER_AUTH_SECRET` | 独立生成的高熵密钥，至少 32 字符。更换后旧会话失效 |
| `ADMIN_EMAIL` | 实际由运营者控制的邮箱，首次验证登录后进入后台 |
| `TENON_SANDBOX` | 正式与预发布均关闭或留空 |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | Google OAuth Web 客户端 |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET` | GitHub OAuth App |
| `RESEND_API_KEY`、`EMAIL_FROM`、`EMAIL_REPLY_TO` | 发信密钥、`MarkGleam <noreply@markgleam.com>`、`support@markgleam.com` |
| `CREEM_API_KEY`、`CREEM_WEBHOOK_SECRET` | 同一商户环境的 API 密钥与通知签名密钥 |
| `CREEM_PRODUCTS` | JSON 字符串 `{"pro-lifetime":"prod_实际商品编号"}`。保持本地商品编号不变 |
| `PAYMENT_TEST_MODE` | 商户测试用 `true`，正式用 `false`。切换时连同密钥、商品和通知配置一起核对 |

涉及密钥的值只保存到 Cloudflare Secrets。第三方凭据未配置时相应功能关闭。可选的后台凭据管理见 [配置金库](../platform/docs/settings.md)，站点所有者需有本地密码并完成邮箱验证。

## 4. 登录与邮件

Google 和 GitHub 分别登记下列授权回调，测试域名使用独立应用。

```text
https://markgleam.com/api/identity/callback/google
https://markgleam.com/api/identity/callback/github
```

浏览器从 `/api/auth/oauth/google` 和 `/api/auth/oauth/github` 启动授权。确认登录前后的语言和页面一致。账户、工单与管理页面提供中英文，日文编辑器链接到英文账户页。

Resend 绑定 `markgleam.com` 根域名，核对 SPF、DKIM、DMARC 和收信 MX。客服邮箱用于回复、退款及隐私请求，开启收件提醒，检查 `email.received` 和账户实时配额。用 Gmail、QQ、163 分别测试验证码收发及回复地址。

验证码发送和验证使用 `/api/auth/otp/send`、`/api/auth/otp/verify`。同一邮箱冷却 55 秒，六位码五分钟有效，最多尝试三次。生产响应不得包含 `previewCode`。检查发信失败日志 `otp_mail_failed`。自助删号要求本人在最近 15 分钟内登录并确认邮箱，待付订单、未结提现和管理权限须先处理。

## 5. Creem 与售后

在 Creem 创建 USD 一次性商品，启用自定义价格，关闭商户端额外折扣。促销码由平台后台创建，按服务端核对的折后价格下单。Webhook 指向 `https://markgleam.com/api/payments/creem/webhook`，订阅 `checkout.completed` 和 `refund.created`。正式开启前应在测试商户完成以下验收。

- 核对站内价、收银台商品、税费和预填邮箱。用户切换语言不改变商品币种。回跳不直接开通权益，站内订单与渠道查单或验签通知匹配后才开通。
- 对同一账号重复点击购买，确认复用待付订单。处理中仅可查单。Creem 无远程关单能力，取消只关闭本地待付订单，需关闭原收银台并丢弃链接。迟到的已验证付款仍记账。
- 在后台按订单号查询，核实原交易后发起全额退款。若响应中断，使用复查功能，避免再次向商户退款。按买家实付币种核对累计退款，全退撤销该笔永久权益，部分退款保留权益。早于付款送达的全退事件不能触发发权。独立赠送或兑换的有效期不受影响。
- 买家通过工单或 `support@markgleam.com` 提供订单号或付款凭证。按站点公布的[退款政策](https://markgleam.com/refund-policy/)办理。不要索取银行卡、密码、验证码或文稿。拒付和争议由商户人工处理。

## 6. 发布与回退

[GitHub Actions](../.github/workflows/worker.yml) 在提交和拉取请求时只验证。生产发布需在 GitHub 的 production 环境配置变量 `MARKGLEAM_D1_ID` 及 Secrets `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_TOKEN`，再从 main 手动执行工作流并选择发布。运行时 Secrets 仍在 Cloudflare 维护。

本地发布时，在已授权的终端设置相同变量，先运行 `npm run build` 和 `npm run deploy:dry`，确认目标、D1 与资源绑定后再执行 `npm run deploy`。若后续增加 R2 等绑定，请将绑定同时写进构建配置。仅在准备好正式切换时绑定 `markgleam.com`，将 www 规范化到裸域并检查三语页面、OAuth、回调、工单、后台与定时任务。

首次切换如遇故障，先暂停新支付并保留通知入口，恢复原静态站路由。后续发布可回退到上一 Worker 版本。已有真实订单后，恢复数据库前须先核对回退点之后的商户交易。

## 7. 升级模板

从 MarkGleam 根目录使用同一台机器上的发行源。先在干净工作区查看计划与冲突，确认后再应用。保留 `platform/.tenonbox.json`，不要手改指纹。

```sh
node ../TenonBox/cli/tenonbox.mjs upgrade plan --dir platform
node ../TenonBox/cli/tenonbox.mjs upgrade apply --dir platform
node ../TenonBox/cli/tenonbox.mjs upgrade verify --dir platform
npm ci --prefix platform
```

产品专属测试放在 `platform/tests/markgleam.test.ts` 和 `tests/instance/`。通用能力优先在 TenonBox 修改、验证，再由 CLI 升级到本实例。升级后重跑第 2 节的检查。

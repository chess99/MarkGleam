# MarkGleam 部署指南

一个 Worker 同时提供编辑器、用户账户、管理后台和 API。静态资源优先处理 33 个公开页面，动态请求交给 TanStack Start。生产数据库使用独立的 Cloudflare D1。公开地址为 `https://markgleam.com`，应用占用域名根目录。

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

## 2. 新建生产资源

- 创建名为 `markgleam-saas` 的空白 D1。旧站的 Pages 数据库使用另一套结构，请保留旧库及其备份，禁止把新迁移指向旧库。
- 使用 [saas/wrangler.jsonc](../saas/wrangler.jsonc) 中的 Worker 名、DB 绑定、兼容日期和每分钟 Cron。数据库编号为全零占位。构建时传入生产环境的 `MARKGLEAM_D1_ID`，生成配置位于 `saas/.output-worker/server/wrangler.json`。每次构建都会覆盖生成配置。
- 为 Worker 设置公开变量和 Secrets。名称见[配置清单](../.dev.vars.example)。确保 `TENON_SANDBOX=false`，初次上线建议设置 `TENON_SALES_PAUSED=true`。任何密钥都应独立生成并保存在平台托管的 Secrets 中。
- 先在预发布环境验证，再把公开域名关联到生产 Worker。核对同域名下是否有其他 Pages、Worker 路由或重定向规则。不要让 CDN 缓存 `/api/*`、`/_serverFn/*`、登录、账户、后台及含身份或 Cookie 的响应。

| 设置 | 用途 |
| --- | --- |
| `APP_URL` | HTTPS 站点根地址，正式站使用 `https://markgleam.com`。如同时配置 `BETTER_AUTH_URL`，两者必须同源 |
| `BETTER_AUTH_SECRET` | 独立随机的长期认证密钥，至少 32 个字符。预发布、生产分别保管 |
| `ADMIN_EMAIL` | 首位生产所有者的邮箱，验证邮箱后才有管理权。登录后台前检查邮箱投递。后台凭据管理还要求账户密码 |
| `EMAIL_FROM`、`RESEND_API_KEY` | 使用已验证发件域名发送验证码、验证链接和重置邮件。也可选择 Cloudflare Email 绑定。邮箱验证码默认开启，发信不可用时隐藏 |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | Google 登录，回调 `/api/identity/callback/google` |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET` | GitHub 登录，回调 `/api/identity/callback/github` |
| `TENON_SALES_PAUSED` | 停止新订单，继续显示原权益并处理已发起的交易和退款 |
| `PAYMENT_TEST_MODE` | 在 Stripe 测试账户中设为 `true`，此时支付宝和微信支付关闭。切换生产须核对测试库和商户隔离 |
| `TENON_SETTINGS_ENABLED`、`TENON_SETTINGS_KEY` | 可选的后台凭据管理。密钥是 32 字节独立随机数的 64 位十六进制表示。备份密钥后再开启 |
| `TENON_CLOUDFLARE_ADMIN` | 可选的后台资源授权面板。直接使用 D1、Workers 或部署变量无需开启 |

OAuth 在服务商后台登记完整 HTTPS 回调地址。验证码五分钟有效，重发有冷却，验证成功立即失效。按源地址限制 `/api/auth/otp/send`、`/api/auth/otp/verify` 的异常流量。需要设置首个密码时，用经过验证的邮箱完成找回流程。

## 3. 价格与收款

[公开商品配置](../saas/src/product.json) 定义 `pro-lifetime`。中文页面以人民币展示，英文、日文使用美元。新站早鸟价分别为 ¥69 和 $15，划线价为 ¥129 和 $29。金额配置使用最小货币单位。新站第一次开户时初始化美元价格，之后通过后台商品页改价。人民币默认使用 `lifetime.cnyPrice`，显式设置 `CNY_PRICES` 时以该映射为准。更新价格时同步修改产品配置和后台，重新构建静态定价与结构化数据。

- Stripe 需要 `STRIPE_SECRET_KEY` 和 `STRIPE_WEBHOOK_SECRET`。为 `/api/payments/stripe/webhook` 配置 `checkout.session.completed`、`checkout.session.async_payment_succeeded`、`checkout.session.expired`、`charge.refunded`、`refund.created`、`refund.updated`、`charge.refund.updated`、`refund.failed`。启用原交易、支付意图和退款读取权限。
- 支付宝直连需要 `ALIPAY_APP_ID`、`ALIPAY_SELLER_ID`、`ALIPAY_PRIVATE_KEY` 和 `ALIPAY_PUBLIC_KEY`。开通对应的网站支付、查单及退款权限。通知入口为 `/api/payments/alipay/webhook`。
- 微信支付直连需要 `WECHAT_APP_ID`、`WECHAT_MCH_ID`、`WECHAT_CERT_SERIAL`、`WECHAT_PRIVATE_KEY`、`WECHAT_PUBLIC_KEY_ID`、`WECHAT_PUBLIC_KEY` 与 32 字节 `WECHAT_API_V3_KEY`。确认 Native 与 H5 权限、H5 域名、支付与退款通知。回调为 `/api/payments/wechat/webhook`。

回调入口应原样转发正文和签名头。Stripe 支持英文、中文和日文返回地址。仅按当前会话在 `/api/access` 中看到的本站订单发起查单。返回链接中的 `checkout` 和 `cancel` 只用于定位和提示。退款结果未知时先回查原交易，避免重复提交。全额退款撤销该笔订单授予的永久权益，有效的限时会员继续保留。

## 4. 发布和回滚

[GitHub Actions](../.github/workflows/verify.yml) 在推送和拉取请求时只验证。生产发布需从 `main` 手动运行工作流并勾选 `deploy`。使用名为 `production` 的 GitHub Environment，配置变量 `MARKGLEAM_D1_ID` 和密钥 `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_TOKEN`。API Token 只授予目标账户必要的 Worker 发布及 D1 迁移权限。发布前核对 Cloudflare 中已有的用户身份、邮件与收款配置。构建不会自动上传这些密钥。

手动发布时，先设置 `MARKGLEAM_D1_ID` 和部署所需的授权，核对目标账户与绑定，并完成备份。以下最后两条命令修改远端环境。

```sh
npm ci
npm run build
npx wrangler d1 migrations list DB --remote --config saas/.output-worker/server/wrangler.json
npx wrangler d1 migrations apply DB --remote --config saas/.output-worker/server/wrangler.json
npx wrangler deploy --keep-vars --config saas/.output-worker/server/wrangler.json
```

发布后用匿名、普通用户和所有者分别核对访问范围。验证账户页、付款回跳、实际验证码送达和商户账务。确认完成后再开启收款。若遇异常，先停卖并保留回调和查单通道。记录 Worker 版本、配置、迁移历史和 D1 恢复点。代码回滚前先核对数据库兼容性，任何数据恢复都应先在独立库试验并核对新增订单与回执。

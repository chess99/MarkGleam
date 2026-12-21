# Cloudflare Pages、D1、登录与支付部署

MarkGleam 的静态界面部署到 Cloudflare Pages，`functions/` 提供 Better Auth、会员查询和支付接口，D1 保存账号、会话、权益、订单与注册事件。Markdown、图片、字体和导出文件不会上传。

## 部署分工

完成 Wrangler 授权后，可以通过命令行创建 Pages 项目和 D1、写入数据库 ID、执行迁移、生成 Better Auth 密钥、部署并检查线上接口。

以下步骤涉及第三方账号、生产权限或域名切换，建议由站点所有者在网页中完成或当场确认：

- 在 Google Cloud Console 和 GitHub Developer Settings 创建 OAuth 应用，并妥善保存 Client ID 与 Client Secret。
- 在 Cloudflare 创建供 GitHub Actions 使用的 API Token，并在 GitHub 仓库中设置 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`。
- 首次授权 Wrangler 所需的 Pages、D1 与 Workers 权限。
- 确认自定义域名从原托管服务切换到 Cloudflare Pages。应先验证 `pages.dev` 地址和登录及测试支付流程，再切换生产域名。

OAuth Secret 和 Cloudflare Token 不要粘贴到聊天、Issue 或提交记录中；可以直接在对应平台的 Secret 设置页填写。

## 1. 创建资源

需要 Node.js 22.22+ 或 24 LTS、Cloudflare 账号和 Wrangler 登录状态。

```bash
npm ci --legacy-peer-deps
npx wrangler login
npx wrangler d1 create markgleam
npx wrangler pages project create markgleam --production-branch main
```

新建环境应把新库的 `database_id` 写入对应的 Wrangler 配置。已有库先备份并确认绑定目标，再按顺序执行迁移。

```bash
npm run db:migrate:remote
```

在 Pages 项目的 **Custom domains** 中绑定 `markgleam.com`，并将 `www.markgleam.com` 规范化跳转到裸域。

## 2. 配置生产变量

在 Cloudflare Dashboard 的 **Workers & Pages → markgleam → Settings → Variables and Secrets** 中设置：

- `BETTER_AUTH_SECRET`：至少 32 位的随机密钥，必须使用 Secret 类型。
- `BETTER_AUTH_URL` 填当前环境的完整源地址，末尾不带斜杠。生产环境用 `https://markgleam.com`，预发布环境用独立固定域名，分别配置 OAuth 回调、D1 与密钥。本地留空时从请求地址推断。
- `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`。
- `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`。
- 邮箱登录需在 Resend 验证发件域名，配置 `RESEND_API_KEY` 和 `MAIL_FROM`。验证码 5 分钟有效，最多尝试 3 次，验证成功立即失效。建议为 `/api/auth/email-otp/send-verification-otp` 和 `/api/auth/sign-in/email-otp` 配置 Cloudflare 限流，控制跨实例请求与发信费用。
- 收款参数见下文。预发布和本地测试采用独立的测试密钥与数据库。没有配置完整的渠道不在界面展示。

本地开发复制 `.dev.vars.example` 为 `.dev.vars`，填入本地值后运行：

```bash
npm run build
npm run db:migrate:local
npm run pages:dev
```

`.dev.vars` 和 `.wrangler/` 已被 Git 忽略，不能提交真实密钥或本地数据库。

## 3. OAuth 回调地址

Google OAuth Web 应用添加：

```text
https://markgleam.com/api/auth/callback/google
http://localhost:8788/api/auth/callback/google
```

GitHub OAuth App 的 callback URL 使用：

```text
https://markgleam.com/api/auth/callback/github
```

本地联调 GitHub 时建议单独创建一个开发 OAuth App，回调地址为：

```text
http://localhost:8788/api/auth/callback/github
```

## 4. 一次性结账

MarkGleam 沿用 Pages Functions、Better Auth 和 D1，移植了 TenonBox 的收银台、验签和微信二维码模块。来源版本为 `a35ae7a`，许可与声明在 `worker/tenon/`。该目录随本仓库维护，未引入 TenonBox 的积分、订阅和管理后台。

`src/config/prices.json` 统一维护价格，金额单位为分。中文早鸟价 CNY 69，常规价 CNY 129。英文和日文均按 USD 15 结账，常规价 USD 29。早鸟期没有自动截止时间。结束时同步更新价格和早鸟文案，重新构建静态页面并检查结构化数据。旧订单保留发起时的金额和币种，切换价格或商户前先核对未完成订单。

| 渠道 | 环境变量 | 服务商接收地址 |
| --- | --- | --- |
| Stripe Checkout | `STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET` | `/api/payments/stripe/webhook` |
| 支付宝 | `ALIPAY_APP_ID`、`ALIPAY_SELLER_ID`、`ALIPAY_PRIVATE_KEY`、`ALIPAY_PUBLIC_KEY` | `/api/payments/alipay/webhook` |
| 微信支付 | `WECHAT_APP_ID`、`WECHAT_MCH_ID`、`WECHAT_PRIVATE_KEY`、`WECHAT_CERT_SERIAL`、`WECHAT_PUBLIC_KEY_ID`、`WECHAT_PUBLIC_KEY`、`WECHAT_API_V3_KEY` | `/api/payments/wechat/webhook` |

- `PAYMENT_TEST_MODE=true` 只启用 Stripe 测试密钥，`false` 启用配置完整的正式渠道，未设置时全部关闭。生产必须使用 HTTPS。密钥仅放在服务端，预览域名不共用生产密钥。配置中每个回调路径前均需加上对应环境的源地址。
- Stripe 使用直连商户的美元银行卡一次性付款。配置 API 版本 2024-06-20，关闭货币自适应、折扣和自动税费差额。订阅 `checkout.session.completed`、`checkout.session.async_payment_succeeded`、`refund.created`、`refund.updated`。服务端需要创建、读取 Checkout Session 和读取 PaymentIntent、Charge 的权限。回跳或手动刷新会查询当前账号在 D1 绑定的原会话，核对金额、币种、订单、扣款与退款状态。
- 支付宝使用普通公钥模式，签约电脑网站和手机网站支付。微信直连商户需开通 Native 和 H5，配置 H5 域名与退款通知地址。H5 下单读取 Cloudflare 提供的客户端 IP，微信内置浏览器 JSAPI 暂不支持。两个渠道使用 RSA-2048，应用或商户私钥为 PKCS#8，平台公钥为 SPKI。微信 API v3 密钥为 32 字节，商户证书序列号和平台公钥 ID 分别配置。国内渠道使用正式网关，启用后会发生真实交易。
- 结账端点 `POST /api/payments/{provider}/session` 验证同源登录会话，按语言核价并锁定渠道。待付款期内复用原单，Stripe 60 分钟，人民币支付 30 分钟。同一订单交易标识唯一，D1 在订单状态变更时原子发放或撤销该笔永久权益。浏览器回跳参数不能开通会员。
- 退款从商户平台办理，支持单笔原路全额退款通知。支付宝需收到含完整 `refund_fee` 的 `TRADE_CLOSED` 通知，微信需收到 `REFUND.SUCCESS`。退款先于付款通知时检查服务商重试记录。部分退款、拒付、重复扣款及缺失通知需要商户人工核对。保留商户侧账单以备对账，删除账号会级联删除本站订单及权益。
- `0002_checkout.sql` 仅增加结账字段、索引和触发器。旧的限期权益沿用原有效期，已移除领取和匿名写入事件接口。

## 5. GitHub Actions

仓库的 `.github/workflows/pages.yml` 会先运行 lint、单元测试、Chromium 端到端测试、前端构建和 Worker 类型检查，再迁移 D1 并发布 Pages。仓库 Secrets 需要配置：

- `CLOUDFLARE_API_TOKEN`：至少包含 Pages 编辑和 D1 编辑权限。
- `CLOUDFLARE_ACCOUNT_ID`。

Better Auth 与 OAuth 密钥保存在 Cloudflare，不放在 GitHub Actions 中。

## 6. 上线核验

1. 在隔离环境执行 `npm run typecheck:worker`、`npm test`、`npm run build` 和 `npm run test:e2e -- --project=chromium`。本地支付测试使用临时 SQLite 数据、签名样本与模拟的服务商响应。
2. 验证 `/api/config` 仅返回可用渠道开关。匿名 `/api/me` 应返回空账号，未登录或跨站的结账请求应被拒绝。验证 OAuth 回跳保留原语言，真实邮箱验证码可送达并只能使用一次。
3. 在 Stripe 测试环境核对订单、回跳、取消后继续、延迟及重复通知、全额退款和跨设备登录。确认支付和撤权结果来自服务端，按订单号核对 D1。人民币渠道另行完成商户签约和受控验收。
4. 用测试账号对比预览、图片、批量 ZIP 和 PDF，检查退出登录后导出恢复 MarkGleam 署名，预设与文稿未上传。核对三种语言的价格、币种与支付页一致。

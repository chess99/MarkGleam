# Cloudflare Pages、D1、登录与支付部署

MarkGleam 的静态界面部署到 Cloudflare Pages，`functions/` 提供 Better Auth、会员查询和支付接口，D1 保存账号、会话、权益、订单与注册事件。Markdown、图片、字体和导出文件不会上传。

## 部署分工

完成 Wrangler 授权后，可以通过命令行创建 Pages 项目和 D1、写入数据库 ID、执行迁移、生成 Better Auth 密钥、部署并检查线上接口。

以下步骤涉及第三方账号、生产权限或域名切换，建议由站点所有者在网页中完成或当场确认：

- 在 Google Cloud Console 和 GitHub Developer Settings 创建 OAuth 应用，并妥善保存 Client ID 与 Client Secret。
- 在 Cloudflare 创建供 GitHub Actions 使用的 API Token，并在 GitHub 仓库中设置 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`。
- 首次授权 Wrangler 所需的 Pages、D1 与 Workers 权限。
- 确认自定义域名从原托管服务切换到 Cloudflare Pages。先在独立的预发布环境验证登录及测试支付。Creem 正式审核前，先在自有域名发布可用的免费工具、定价和政策页，生产收款暂时关闭。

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
- 邮箱登录使用 Resend。配置 `RESEND_API_KEY` 和 `MAIL_FROM="MarkGleam <noreply@markgleam.com>"`，可选的 `MAIL_REPLY_TO` 默认取 `src/data/policies.json` 里的 `support@markgleam.com`。同一邮箱也要出现在 Creem 商店与收据上。
- 起步时用根域收发，先验证 `cearl.cc` 和 `markgleam.com`，为下一站留一个槽位。[Resend 官方配额](https://resend.com/docs/knowledge-base/account-quotas-and-limits)为免费团队提供 3 个验证域名、3 个 Inbox，每天 100 封、每月 3,000 封，收发共用。日限额按 UTC 零点重置。给客服 Inbox 设置 `email.received` 提醒，向测试地址发信确认提醒和回复均能收到。提醒接收端单独配置，不要把收件事件发往支付回调。
- 验证码 5 分钟有效，最多尝试 3 次，验证成功后失效。D1 只存带密钥的限流摘要、计数和过期时间。每个邮箱 55 秒内最多发送 1 次，同一 IP 每分钟最多 6 次。登录校验每分钟每邮箱 5 次、每 IP 15 次。为 `/api/auth/email-otp/send-verification-otp` 和 `/api/auth/sign-in/email-otp` 设置 Cloudflare 边缘限流。出现 `otp_mail_failed` 时按状态码检查域名与团队额度。
- 测试和生产使用不同的 D1、OAuth 应用、登录密钥与 Creem 配置。测试订单可实际开通测试库的永久权益，切换支付开关不会清除数据库中的测试记录。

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

## 4. Creem 一次性结账

新订单只通过 Creem（Merchant of Record）收款。中英日界面共用 `src/config/prices.json` 中的美元商品，首发价 USD 15，常规价 USD 29。金额按美分存储。税费及买家实际支付币种由收银台展示。早鸟期未设自动截止时间，改价前核对未完成订单并同步静态页。Stripe、支付宝和微信的历史订单仍可在原渠道配置有效时查单、关单或处理回执，不能新建直连订单。

### 配置与审核

| 环境变量 | 设置 |
| --- | --- |
| `PAYMENT_TEST_MODE` | 预发布填 `true`，正式收款填 `false`。留空时关闭新单 |
| `CREEM_API_KEY` | 与当前环境、商店对应的服务端 API 密钥 |
| `CREEM_PRODUCT_ID` | 对应环境的美元一次性商品 ID，使用 `custom_price`，单件销售，不用订阅与折扣 |
| `CREEM_WEBHOOK_SECRET` | 当前环境 Webhook 的签名密钥，不与 API 密钥混用 |

1. 预发布使用测试商品和独立 Webhook，订阅 `checkout.completed`、`refund.created`。回调地址用预发布源地址加 `/api/payments/creem/webhook`。先验证成功付款、重复回执、付款处理中、部分与全额退款。
2. 按 [Creem 审核清单](https://docs.creem.io/merchant-of-record/account-reviews/account-reviews) 访问自有域名，检查工具、定价、政策页和客服邮箱。`pages.dev` 适合测试，无法替代提交审核的自有域名。审核期间生产站可不配收款密钥。平台可能用全额折扣试购，当前仅自动交付足额订单，审核需要 PRO 时预先协调测试访问。
3. 在 Creem 完成个人资料、身份和收款账户审核，按实际获批渠道配置结算。正式 Webhook 使用 `https://markgleam.com/api/payments/creem/webhook`。在生产库确认无测试订单后使用正式商品、密钥、签名密钥并启用正式模式。

### 付款、撤权与排查

- `POST /api/payments/creem/session` 校验同源登录会话、报价、商品和环境，只用已验证的账号邮箱预填收银台。浏览器回跳只触发查单，URL 中的金额和成功标志不作为开通依据。
- `POST /api/payments/creem/verify` 和 `POST /api/payments/creem/cancel` 只接收本站订单号 `orderId`，由服务端根据原始绑定查单。`processing` 时保留订单，暂不允许取消和重复下单。已有 Creem 会话的过期状态以渠道为准。用户取消未付订单只关闭本站记录，旧支付链接可能仍有效，须弃用。若迟到付款导致重复扣款，按交易号核实并退回多收的一笔。
- [Creem 回执](https://docs.creem.io/code/webhooks) 使用原始请求体和 `creem-signature` 做 HMAC-SHA256 验签。商品报价与订单用 USD 核对，交易和退款按订单换汇快照的实付币种核对，禁止用实时汇率倒推。
- 部分退款保留权益。全额退款只撤销该笔订单的授权。先到的全额退款如含完整会话与交易绑定，会直接记入退款终态。缺失、错序或异常通知须核对商户后台原交易并重放，按 `payment_failed`、`requestId` 与渠道状态查日志，避免复制完整支付链接、回调原文或密钥。
- 升级前备份 D1，按序执行 `0001` 至 `0004`，核对订单数、交易号与历史权益。删除账号需确认邮箱并处理未完成订单，保留解除关联后的交易记录。

### 售后与政策页面

`src/data/policies.json` 维护三语公开文案及客服邮箱，入口为 `/privacy/`、`/terms/` 和 `/refund-policy/`，英文与日文分别加 `/en` 和 `/ja` 前缀。首次购买 14 天内可申请全额退款，按邮件发出时间核对。重复扣款、权益未交付和核心功能异常可另行核查。客服通过购买邮箱及订单号或凭证核实原单，在商户后台操作，并核对回执与权益撤销。删除账号不会触发退款。

上线前配置 `support@markgleam.com` 收发和转发，核对运营主体、目标市场披露要求与记录保留期限。为实际发信域配置 SPF、DKIM 和 DMARC，分别测试 Gmail、QQ 和 163 邮箱的收件箱、垃圾箱与回复路径。

## 5. GitHub Actions

仓库的 `.github/workflows/pages.yml` 会先运行 lint、单元测试、Chromium 端到端测试、前端构建和 Worker 类型检查，再迁移 D1 并发布 Pages。仓库 Secrets 需要配置：

- `CLOUDFLARE_API_TOKEN`：至少包含 Pages 编辑和 D1 编辑权限。
- `CLOUDFLARE_ACCOUNT_ID`。

Better Auth 与 OAuth 密钥保存在 Cloudflare，不放在 GitHub Actions 中。

## 6. 上线核验

1. 在隔离环境执行 `npm run typecheck:worker`、`npm test`、`npm run build` 和 `npm run test:e2e -- --project=chromium`。本地支付测试使用临时 SQLite 数据、签名样本与模拟的服务商响应。
2. 验证 `/api/config` 仅返回可用渠道开关。匿名 `/api/me` 应返回空账号，未登录或跨站的结账请求应被拒绝。验证 OAuth 回跳保留原语言，真实邮箱验证码可送达并只能使用一次。
3. 在 Creem 测试环境完成上述支付验收，核对 D1 的订单和权益。正式审核通过并配置正式凭据后，再授权执行一笔实付与原路退款验收。
4. 用测试账号对比预览、图片、批量 ZIP 和 PDF，检查退出登录后导出恢复 MarkGleam 署名，预设与文稿未上传。核对三种语言的价格、币种与支付页一致。

# Cloudflare Pages、D1 与登录部署

MarkGleam 的静态界面部署到 Cloudflare Pages，`functions/` 提供 Better Auth、会员领取和漏斗事件接口，D1 保存账号、会话、会员、订单占位与事件数据。Markdown、图片、字体和导出文件不会上传。

## 部署分工

完成 Wrangler 授权后，可以通过命令行创建 Pages 项目和 D1、写入数据库 ID、执行迁移、生成 Better Auth 密钥、部署并检查线上接口。

以下步骤涉及第三方账号、生产权限或域名切换，建议由站点所有者在网页中完成或当场确认：

- 在 Google Cloud Console 和 GitHub Developer Settings 创建 OAuth 应用，并妥善保存 Client ID 与 Client Secret。
- 在 Cloudflare 创建供 GitHub Actions 使用的 API Token，并在 GitHub 仓库中设置 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`。
- 首次授权 Wrangler 所需的 Pages、D1 与 Workers 权限。
- 确认自定义域名从原托管服务切换到 Cloudflare Pages。应先验证 `pages.dev` 地址和登录领取流程，再切换生产域名。

OAuth Secret 和 Cloudflare Token 不要粘贴到聊天、Issue 或提交记录中；可以直接在对应平台的 Secret 设置页填写。

## 1. 创建资源

需要 Node.js 22、Cloudflare 账号和 Wrangler 登录状态。

```bash
npm ci --legacy-peer-deps
npx wrangler login
npx wrangler d1 create markgleam
npx wrangler pages project create markgleam --production-branch main
```

把创建 D1 后返回的 `database_id` 写入 `wrangler.toml`，替换 `REPLACE_WITH_D1_DATABASE_ID`。然后执行：

```bash
npm run db:migrate:remote
```

在 Pages 项目的 **Custom domains** 中绑定 `markgleam.com`，并将 `www.markgleam.com` 规范化跳转到裸域。

## 2. 配置生产变量

在 Cloudflare Dashboard 的 **Workers & Pages → markgleam → Settings → Variables and Secrets** 中设置：

- `BETTER_AUTH_SECRET`：至少 32 位的随机密钥，必须使用 Secret 类型。
- `BETTER_AUTH_URL`：`https://markgleam.com`。
- `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`。
- `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`。
- `PROMO_ENABLED`：`true` 开放领取，`false` 立即关闭新领取。
- `PROMO_DURATION_DAYS`：默认 `365`，只影响新领取。
- `PROMO_CAMPAIGN_ID`：默认 `early_access_v1`；每个账号在同一活动版本只能领取一次。调整活动力度时应新建版本，不要复用旧 ID。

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

## 4. GitHub Actions

仓库的 `.github/workflows/pages.yml` 会先运行 lint、单元测试、Chromium 端到端测试、前端构建和 Worker 类型检查，再迁移 D1 并发布 Pages。仓库 Secrets 需要配置：

- `CLOUDFLARE_API_TOKEN`：至少包含 Pages 编辑和 D1 编辑权限。
- `CLOUDFLARE_ACCOUNT_ID`。

Better Auth 与 OAuth 密钥保存在 Cloudflare，不放在 GitHub Actions 中。

建议再为 `POST /api/events` 配置 Cloudflare Rate Limiting 规则，限制单 IP 的异常高频写入；该接口需要接收未登录的定价页和领取漏斗，所以不能只依赖登录态防刷。

## 5. 上线检查

- `/api/config` 返回活动状态、365 天和已启用的登录提供商。
- 未登录访问 `/api/me` 返回空账号；调用 `/api/membership/claim` 返回 401。
- Google、GitHub 均能回到原领取入口并自动领取。
- 领取后账号菜单、定价页和导出弹窗显示相同到期日。
- 关闭 `PROMO_ENABLED` 后，新用户看到活动结束状态，已有 PRO 仍可无水印导出。
- 账号删除后 Better Auth 数据与会员、订单记录级联删除，匿名化漏斗事件保留且不再关联用户。

当前未接真实支付。`purchase_order` 只用于未来年付和永久版，不应在接入支付前创建成功订单或展示可购买按钮。

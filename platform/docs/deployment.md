# 部署指南

## Node 与容器

1. 安装 Node.js 22.22+（22 LTS）或 24.12+，执行 `npm ci`、`npm test` 和 `npm run build`。Nitro 产物位于 `.output/`，保留完整目录。
2. 用运行环境的密钥服务设置 APP_URL、BETTER_AUTH_SECRET（至少 32 个高熵字符）、ADMIN_EMAIL、邮件或 OAuth 凭据（受限后台亦可配置配对的 OAuth 凭据，见[认证与恢复](identity.md)），关闭 TENON_SANDBOX，使用全新的 TENON_DATA_DIR 或 DATABASE_URL。生产入口直接读取进程环境。
3. 执行 `node cli/tenonbox.mjs doctor --production` 检查配置。启动 `npm start`，使用 `NITRO_HOST=127.0.0.1`、`NITRO_PORT=3000` 可明确限制为本机访问。反向代理必须固定公开域名，转发正确的 Host 和 Origin，并在入口做按客户端来源的限流。
4. 通过 HTTPS 注册并验证站点所有者，检查管理员入口和普通用户边界。先在第三方测试模式完成结账、退款和通知复核，再启用正式凭据。

容器使用仓库的多阶段 Dockerfile。镜像构建前确认上下文无个人数据，运行时将具备写权限的持久卷挂载到 /data。SQLite 使用单机本地磁盘，多个实例应共用 PostgreSQL。PostgreSQL 初次运行需要建表权限。

## Workers

默认 `npm run worker:dev` 使用本地 D1。要改用 Hyperdrive，先在独立 PG 上完成迁移，再按[数据库指南](databases.md)替换绑定。构建和验证命令见 [验证手册](testing.md)。部署前为独立环境创建 D1，将 wrangler.jsonc 中的全零数据库编号替换为绑定目标的真实编号，并检查 Worker 名称、定时任务和路由归属。根配置管理 DB 和 Cron；构建产物的配置会补上运行时入口和 ASSETS 绑定。

需要持久化博客图片、工单附件时，在根 `wrangler.jsonc` 的顶层配置以下绑定，并把示例名称换成当前环境的两个独立 R2 桶。工单桶不得开放 r2.dev 或绑定公开域名，下载必须经过应用鉴权；博客图片也可经应用提供，无需给桶开放公共权限。
```json
"r2_buckets": [
  { "binding": "JOURNAL_FILES", "bucket_name": "tenon-journal" },
  { "binding": "TICKET_FILES", "bucket_name": "tenon-tickets-private" }
]
```

生产密钥使用相应环境的 Workers Secrets，公开变量可从部署环境注入。勿将本机预览配置带入生产。检查绑定后执行 `npm run build:worker` 和 `npx wrangler deploy --dry-run --config .output-worker/server/wrangler.json`，发布命令 `npm run worker:deploy` 会修改远程站点。不要在本机验证或 CI 验收中执行发布命令。

请实测账号注册与登录的 CPU 时间、D1 事务、媒体传输内存和模型调用的最长耗时。开发模拟器无法验证线上资源配额，第三方 API 也可能限制边缘节点出口。

## 升级与恢复

发布前记录代码版本、环境变量版本和数据库快照。SQLite 在线备份应使用其备份接口，或停写并关闭进程后连同日志文件一起保存。PostgreSQL 与 D1 采用一致性备份，同时保存对象桶、支付配置和订阅事件版本。必须先在隔离实例恢复并核对用户数量、积分余额和历史订单，再执行生产升级。

从旧快照恢复可能丢失近期回执和幂等记录。恢复期间暂停对外收款和通知，按支付服务商的账目对账并查漏补缺，然后重新放行。禁止仅凭浏览器支付回跳补发权益。

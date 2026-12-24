# 验证手册

验证目标是判断同一用户动作在不同入口和运行环境下是否产生同样的业务结果。所有测试都使用合成数据。不要在测试进程里配置商户凭据、生产数据库或真实通知地址。

## 生成项目自测

首次运行执行 `npm ci` 和 `npx playwright install chromium`。随后依次执行 `npm run check:arch`、`npm test`、`npm run build` 和 `npm run test:e2e`。只验证核心流程可执行 `npm run test:e2e -- tests/core.spec.ts`。测试服务每次使用新的本机沙盒目录。各浏览器文件可单独运行，共用测试管理员，可用 `TENON_E2E_ADMIN_PASS` 设置本次运行的沙盒口令。

| 安装范围 | 单测与集成测试 | 浏览器场景 |
| --- | --- | --- |
| 核心 | 领域权限、账户、会话、角色、通知投递、设置、存储、数据库与备份 | `core.spec.ts` 注册登录、公共页面、收件箱、账户设置、后台授权、语言和主题 |
| billing | 订单、履约、支付渠道、并发记账和兑换 | `billing.spec.ts` 套餐、购买、历史订单、扫码和后台分页 |
| ai | 任务与对话、模型协议、对象存储 | `ai.spec.ts` 访客创作、历史会话、失败恢复和下载 |
| content | 发布、检索、元数据与访问控制 | `content.spec.ts` 搜索、翻页、编辑、关联阅读和站点地图 |
| support | 工单隔离与权限 | `support.spec.ts` 提交、后台筛选和长工单 |
| agents | 令牌、审批和 MCP 权限 | `agents.spec.ts` 令牌翻页、筛选与撤销 |
| showcase、affiliate | 投稿审核、佣金、提现、邀请码补齐及跨模块通知 | 在相关模块启用时检查移动页面 |

模块独占测试在 `src/contracts/modules.ts` 中随模块登记。`remove` 会移除相应文件，`disable` 保留文件，按功能开关跳过不适用的场景。表结构测试按安装清单核对，停用功能仍保留表。发行仓库另有 `src/platform/cli.test.ts`、`tests/acceptance.mjs`、`tests/matrix.mjs`、`tests/presets.mjs`、`tests/upgrade-history.mjs` 和 `tests/worker-payments.mjs`，生成项目不分发这些发行验收文件。

## 发行仓库发布前检查

使用 Node.js 22.22+（22 LTS）或 24.12+。从根目录执行 `npm ci`。准备 Playwright Chromium，或设置 `PLAYWRIGHT_CHANNEL=chrome` 使用本机 Chrome。CI 单独运行裁剪矩阵。

```sh
npm run check:arch
npm run build
npm run build:worker
npm test
node --import tsx tests/upgrade-history.mjs
node tests/worker-payments.mjs
node tests/matrix.mjs sqlite d1
npm run test:e2e
node tests/presets.mjs
node tests/start-gate.mjs node .output/server/index.mjs
node tests/start-gate.mjs d1 .output-worker/server/wrangler.json
# 跨页面邀请、无脚本隐私表单、邮箱和模拟 OAuth 注册，全部在本机临时沙盒
node tests/start-gate.mjs node .output/server/index.mjs --acquisition
node tests/start-gate.mjs d1 .output-worker/server/wrangler.json --acquisition
npx wrangler deploy --dry-run --config .output-worker/server/wrangler.json --outdir .data/worker
git diff --check
```

## 架构检查

`npm run check:arch` 检查领域层和前端层的导入、Workers 运行时与 Cron 等入口的本地依赖闭包、分发文件和疑似泄露的私钥或令牌。类型导入、再导出和动态导入都参与检查。受检查的代码中，动态导入须使用可静态读取的路径字面量。凭据诊断只报告位置，不回显内容。

发行仓库新增源码或文档时更新 `cli/files.mjs`。完整发行检查统一的 Start 路由、两类运行时、7 个模块的表、操作与路由。完整发行的精确数量以架构门禁为准。生成项目按 `.tenonbox.json` 检查分发文件、指纹范围、模块依赖及功能开关。可自行增加文件、表、操作和路由，无需登记到发行清单。新增代码仍须遵守分层约束，两种数据库的表、列和外键须一致。门禁按 `src/contracts/modules.ts` 检查受管模块的实现、重复声明和跨模块外键。

## 构建与首屏脚本

`src/platform/cli.test.ts` 按 `.dockerignore` 的包含和排除顺序在临时目录重建默认镜像的构建上下文，确认其中没有 CLI、适配器和测试文件。测试连接本机依赖，执行 Nitro Node 构建、类型和脚本预算检查，并核对启动文件。实际镜像构建由发行仓库 CI 的 Docker 任务执行。

`scripts/check-bundle.mjs` 从客户端入口递归解析静态导入和再导出，按文件去重，累计原始字节和逐文件 gzip 字节。动态导入只在页面实际预加载对应脚本时计入该页预算。

| 检查范围 | 原始上限（字节） | gzip 上限（字节） |
| --- | ---: | ---: |
| Start 入口及静态依赖 | 415,000 | 140,000 |
| Start 单页脚本和模块预加载的静态依赖 | 445,000 | 150,000 |

公开页行为由 `tests/start-gate.mjs` 分别启动 Node 服务和本机 workerd 沙盒验证，不把 Node 渲染结果推定为 Worker 结果。

## 预设与生命周期

`node tests/presets.mjs` 在 `.data/presets-*` 下生成项目，逐一核对模块源码与测试、依赖和锁文件、指纹清单、工作流及 CLI 更新计划，再运行架构检查。所有预设共用根入口；脚本只在本机空闲端口启动沙盒，结束时清理该次临时数据。

矩阵覆盖七种产品预设，以及纯内容站、最小项目加 AI、创作站去工单三种裁剪组合。可追加预设名运行单项，例如 `node tests/presets.mjs launch directory`。每个生成项目构建自己的路由树与 Nitro Node 产物，检查注册、SQLite 表、启用模块的实际写入、OpenAPI 和关闭模块的拒绝响应。最小项目加入自定义页面，停服加装计费与推广，再连接同一数据库验证旧账户购买、新用户返佣。另有测试核对定价和内容路由是否随模块增删。

`src/platform/cli.test.ts` 对 `sqlite`、`pg`、`d1` 三种目标逐一检查新工程只有一份锁文件、不含旧适配器、工作流对应 PostgreSQL 和 Workers 配置。升级用例保留用户文件；退役入口如有本地改动，整批更新停止。

发行验收 `node tests/worker-payments.mjs` 从本项目 Workers 配置读取实际入口、兼容日期及标志，在本地 workerd 中运行正式模式的结账路径，所有出网请求由合成商户截获。正确的 API 响应应能创建会话，307 跳往其他主机则必须中止。合成付款入账后，测试模拟商户已接受全额退款但响应丢失，销毁 workerd 并重新打开原 D1；核实只发出一次退款请求，查回成功才冲销积分和佣金，重复核对不会再记账。未验证真实商户或远端部署。

### 升级与迁移回归

`node --import tsx tests/upgrade-history.mjs` 从本仓库的固定提交 `e1e8b13` 导出旧代码，在空白 SQLite 文件及本地 D1 中实际注册、购买、兑换和发布，再用当前代码打开同一数据库。核对历史会话、订单、账本、佣金和已用/未用兑换码，最后二次初始化确认迁移没有重放。此外，脚本从 `6025b9e` 的旧 CLI 生成 Vite/minimal、Next/content、Start/studio 三个项目，验证退役文件的指纹、冲突阻止写入、原有品牌与自建文件保留及重复升级。运行需要 Git、tar 和包含这些提交的本地历史，无需数据库 URL；不切换工作树、不启动公网服务，也不读取线上数据。D1 在本地绑定运行；完整 Workers HTTP 入口由数据库矩阵单独覆盖。

- `inspect` 核对四类文件、修改和缺失路径。`upgrade check`、`upgrade plan` 和 `upgrade apply --dry-run` 应给出相同计划。双方修改同一受管文件时整批停止。初始文件和自建文件保持原样。应用后用 `upgrade verify` 检查完整性，旧清单转为格式 3 后不应含初始文件指纹。
- `src/platform/cli.test.ts` 比较旧库执行 `npm run db -- status` 和 `npm run db -- migrate --dry-run` 前后的文件字节，再执行两次 `npm run db -- migrate` 核对首次登记和重复执行结果。
- `src/platform/db/schema.test.ts` 在 SQLite 和本地 D1 检查新库、缺少 `schema_migrations` 和历史列的旧库，核对回填结果与时间戳。去掉 `agents` 后只保留工作区和角色两项迁移。

## 本机验收

已有桌面 Chrome 时可省略安装 Chromium，PowerShell 里设置 `$env:PLAYWRIGHT_CHANNEL = "chrome"`。浏览器测试默认独占本机 4186 端口，不复用旧实例。端口已被占用时，可用 `TENON_E2E_PORT` 指定其他空闲端口。失败截图和跟踪文件位于 `.data/e2e`，可能包含本机沙盒链接，勿公开。

数据库验收会启动独立服务进程。D1 使用 Wrangler 的本地模拟器并隔离持久化目录。PostgreSQL 可设置环境变量 `TEST_POSTGRES_URL` 后执行 `node tests/matrix.mjs pg`，只允许连接专用的空白测试库。运行器检测到已有应用状态表会退出，运行后保留测试数据以便复核。每次重测应换用新数据库。

`npm test` 在安装计费模块后运行 `src/platform/concurrency.test.ts`。下述完整场景还需要 AI、推广和令牌模块。每种数据库用独立沙盒，50 次同钱包预占须有 10 次成功、40 次积分不足，20 个不同幂等键确认订单只入账和返佣一次，退款与任务结算竞争后按已消费金额核对净余额，30 人抢 5 个兑换名额时核对获奖账户与数据库明细。测试输出从发起 50 个 HTTP 请求到收齐响应的耗时，不含注册和数据库初始化。D1 使用不持久化的本地绑定。除单实例基线外，另开 8 个独立数据库包装和 API 实例，共享该绑定并各自管理内存队列，重复同钱包 50 并发，核对余额、预占、批次、账本和任务数。设置 `TEST_POSTGRES_URL` 时，另在随机临时模式中运行同一套测试，结束后清理该模式。

发行仓库 CI 的单测和黑箱验收共用一个专用 PostgreSQL 数据库。`schema.test.ts` 与 `concurrency.test.ts` 各自创建随机 schema，连接池限定 `search_path` 并核对 `current_schema()`。两组用例均在 `finally` 中执行 `DROP SCHEMA … CASCADE`。单测后检查 `public` 仍为空，再运行 `node tests/matrix.mjs sqlite pg d1`。

## 履约、通知和派发恢复回归

- `src/domain/billing.test.ts` 注册随订阅发放兑换码的处理器。在发码和撤码时分别注入异常，核对订单、订阅、积分和兑换码一起回滚。重放成功回执只产生一次履约。
- `src/platform/affiliate.test.ts` 使用内存数据库和两个通知渠道，逐项核对六类事件。预演、单独写审计、重复幂等键、重复回执及结算失败都不得增加投递记录。`src/platform/core.test.ts` 另用模拟网络验证结构化字段、实体归属、签名、重投编号和旧版空载荷兼容性。
- `src/providers/models.test.ts` 在内存数据库启用正式模式，以模拟网络完成派发，在第二次写事务前中断。推进时钟至 300 秒和 3600 秒，再分别多走 1 毫秒，核对派发次数、轮询方法、失败状态、释放流水与积分批次。重复维护不得再次退回积分。

## 订单、文章和个人历史回归

- `src/platform/billing.test.ts` 先创建待付月单，再连续创建 105 笔一次性订单。再次订阅须复用原订单，按编号查询、分页末页和支付状态一致。跨账户读取须返回 404。
- 通过发布操作写入 51 篇各 50,000 字的文章。分别按匿名、普通用户和管理员身份读取 `/api/state`，对响应体的 UTF-8 字节数断言 `< 16 × 1024`。以末尾标记搜索正文，核对摘要未包含该标记，详情逐字匹配。
- 普通用户和管理员各生成 20 首沙盒音乐，检查状态响应小于 16 KiB，按需读取 WAV 文件头和 SVG 正文，并验证会话、归属及格式限制。
- 同一对话完成 101 轮，再加入 100 个会话，核对首轮原文、标题和末页。创建 101 个有效令牌，从末页撤销最早一个并检查原令牌返回 401。
- 个人历史各写入 110 条，验证首页、跨页、空页、总数、到期流水、对话隔离及首尾工单的 55 条消息。浏览器用例另覆盖历史订单继续支付、扫码手动刷新和自动轮询、长工单跨页、文章翻页、关联阅读和编辑。扫码渠道由浏览器模拟，入账使用本机沙盒。

## 验收范围

| 入口 | 核心断言 |
| --- | --- |
| `npm test` | 记账、到期和退款，权限与生命周期，外部协议模拟，脚手架与持久化 |
| `tests/acceptance.mjs` | HTTP 注册、用户隔离、并发支付、佣金撤回、任务预占和退回、订阅取消、博客、工单、付费审核、兑换竞争 |
| `tests/acceptance.mjs` 的 MCP 用例 | 令牌只看到授权工具，预览没有副作用，人工批准后发放积分，撤销令牌立即生效 |
| `tests/*.spec.ts` | 浏览器保留访客输入，完成注册与创作，下载并打开作品，移动端布局，购买与工单，语言与主题记忆，对话历史与删除，中文文章搜索与服务端元数据 |
| `tests/presets.mjs` | 根工程的预设裁剪、构建、模块加装与本机沙盒回归 |
| `node --import tsx --test tests/mcp-transports.mjs`（agents + content） | 官方 SDK 客户端分别连接真实本机 HTTP 端口、子进程 stdio，验证预览、人工批准、轮换、撤销和托管指南；构建 Worker 后加环境变量 `TENON_MCP_WORKER=1`，同一官方客户端再验本地 workerd 和 D1 |
| Wrangler dry run | 只生成 Worker 发布包并检查绑定，不向线上部署 |

根目录验收数据以默认 studio 产品为基准。定制功能后同步调整产品级验收场景。`minimal` 和 `studio` 在各自的生成目录执行 `npm ci --offline`，其余组合复用发行源的依赖；先在发行源完成 `npm ci` 以填充本机 npm 缓存。

## 真实服务验收

协议测试使用受控返回值，可重复检查签名、金额、重放、乱序、网络失败等分支。接入商户测试账号后，再核对每一笔交易在商户端、订单、积分流水、佣金和通知之间的对应关系。回调与浏览器回跳的到达顺序都要覆盖。

模型服务需核对任务提交、供应商状态、结果保存、访问权限、超时恢复和实际成本。对外提供服务前单独完成 HTTPS、密钥轮换、域名、邮件送达、备份恢复、隐私与负载验收。

本地文件型 libSQL 验证不代表真实托管 Turso、Hyperdrive 或远程 D1 已验证，服务端连接与迁移范围见[存储与迁移](databases.md)。

### 上线前仍需复核

支付商户、OAuth、邮件、对象存储、推理模型、客服、统计和机器人通知使用本机沙盒、协议样例或模拟网络进行开发验证。没有真实扣款、推理费用、远程消息投递或生产环境发布。每种渠道的具体条件见 [服务商说明](providers.md)、[人民币收款](domestic.md)、[通知与认证](platform.md) 和 [凭据管理](settings.md)。

当前版本侧重小型独立站。管理员完整列表的响应体随历史记录增长，生产环境定时检查超时任务。已验证的站点管理员可在订单详情核对并办理 Stripe、PayPal、Creem 及支付宝和微信直连商户的合资格全额退款；境内纯人民币订单需原收款商户及资金证据，见[渠道边界](domestic.md)。未提供部分退款、自动催收、线下佣金自动打款或任意模型工作流转换。部署前应按真实并发量、订单历史和模型耗时独立压测。

本地 Hyperdrive 验收使用本机 PostgreSQL 的全新专用数据库（命名 tenon_gate_*），设置 TEST_HYPERDRIVE_URL。执行 npm run build:worker 后运行 node --import tsx tests/worker-hyperdrive.mjs。会初始化该空库并写入测试账号，不接受非回环地址。测试涵盖实际 workerd、Worker 重启后读取和 SSR，不能证明云端连接池、证书与访问策略。

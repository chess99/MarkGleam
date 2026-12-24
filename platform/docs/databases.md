# 数据库切换、备份和恢复

## 选择存储

Node 服务与备份工具读取相同的进程环境变量。配置数据库之前先创建独立数据库或 SQLite 目录，首次连接会自动初始化应用表。沙盒和生产必须使用不同的库。连接串及令牌属于凭据，请交给运行环境的密钥管理功能，不要写入产品配置、公开的 VITE_ 变量或版本库。

| 存储 | 配置 | 注意事项 |
| --- | --- | --- |
| SQLite | 不设 DATABASE_URL 与 TURSO_DATABASE_URL，设置 TENON_DATA_DIR | 默认目录为 .data，文件名 tenon.sqlite，使用 WAL。容器需挂载持久卷 |
| PostgreSQL | DATABASE_URL 使用 postgres:// 或 postgresql:// | 应使用主库地址，按托管商要求设置 TLS 和可信证书 |
| Cloudflare D1 | Workers 环境的 DB 绑定 | 独立于 Node 连接串，使用 D1 控制台和供应商原生备份恢复工具 |
| Turso / libSQL（Node） | 设置 TURSO_DATABASE_URL 和 TURSO_AUTH_TOKEN；DATABASE_URL 优先 | 采用官方客户端的 HTTPS 事务，令牌不放进 URL；独立文件型 libSQL 可用 file: 连接且不设置令牌 |
| Workers + PostgreSQL | 用 HYPERDRIVE 替换 DB 绑定，开启 nodejs_compat | 使用主库，**关闭 Hyperdrive 查询缓存**，由 Node 运维命令在主库完成迁移后再切换。绑定不可同时出现 |

Hyperdrive 配置见 [Cloudflare 官方 PostgreSQL 指南](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/)。在自己的 Wrangler 文件里把 `d1_databases` 换为 `"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "<实际 ID>" }]`。正式运行时仅校验环境与迁移状态，不用请求账号执行 DDL。每次请求或定时事件按需创建一个轻量池，SSR 及同一请求内的查询复用；响应流结束或取消并完成关联后台任务后关闭池。不同请求不共享池，由 Hyperdrive 管理跨请求连接。通过本地 Wrangler 的 `localConnectionString` 可连隔离的本机 PG 检查相同 Worker 代码。托管链路的 TLS、实际绑定和缓存策略仍须在自己的预发布环境确认。

Turso 事务应保持短小，不能把网络调用、文件处理放进业务事务。SDK 连不上、提交结果未知或超时就返回失败，不自动重放。远程服务的事务超时和写入配额也适用于初始化与整库恢复；遇到超限使用供应商原生快照，在隔离环境预演。详见 [Turso TypeScript SDK](https://docs.turso.tech/sdk/ts/reference)。

CLI 的 `--database` 记录目标数据库并选择[持续集成步骤](cli.md#测试和持续集成)。它不会修改运行时连接。Node 的本机验收使用独立的 SQLite 沙盒。验证 Workers 的 D1 读写要运行[数据库验收](testing.md#本机验收)，Wrangler 打包预演只检查发布包和绑定。

## 版本化迁移

在项目目录设置与应用相同的连接和 `TENON_SANDBOX`，先只读核对目标库。执行迁移前保留可恢复的备份。

```sh
npm run db -- status
npm run db -- migrate --dry-run
npm run db -- migrate
npm run db -- status
```

- `status` 展示配置环境、库内环境、结构版本、已安装表、历史表、自建表及行数。未初始化时库内环境和版本为 `null`。它和 `migrate --dry-run` 都不会初始化数据库，可检查缺表、缺列的旧库。
- `appliedMigrations` 列出已登记的编号、名称和毫秒时间戳。`pendingMigrations` 列出待处理步骤及补列、回填语句。已有列但缺少记录时，语句列表为空，只需补登记。新库会先按当前结构建表。
- `migrate` 和服务启动使用相同的初始化流程。`appliedNow` 列出本次处理的编号，`alreadyApplied` 列出此前已完成的编号。再次执行会保留原时间戳。迁移完成后确认 `pendingMigrations` 为空。

`schema_migrations` 按编号去重。SQLite 在立即事务中执行，PostgreSQL 在持有事务级咨询锁时执行。D1 由 Workers 连接时自动处理，每次补列与数据回填、登记在同一批次提交。新库直接登记已满足的步骤。审批迁移只随 `agents` 分发。现有回填不可逆，需要回退时使用迁移前备份。以后添加可逆步骤时，在 `src/platform/db/migrations.ts` 提供按执行顺序排列的 `down` 语句。

空库只有初始化元数据、迁移记录或限流记录时，备份命令会拒绝生成空快照。恢复兼容缺少迁移表的旧版关系快照，始终保留目标库自己的迁移记录。

## 事务与数据边界

首次连接会创建当前安装范围内缺失的受管表，保留其他模块留下的历史表。系统通过 `tenon_meta` 检查环境与结构版本。已有关系库会补齐角色更新时间、审批所属用户和工作区版本。前两项按创建时间和令牌所有者回填，`workspaces.version` 缺列时从 0 开始，重复打开保留现值。恢复早期 `TENONDB2` 关系快照时也会补齐缺失的工作区版本。旧版单行快照库不支持原地升级，请保留原库和原版本，在独立环境完成数据转换和对账。升级 D1 时先暂停写入，待所有实例切换到新版本后再开放，避免两套并发协议混用。

每个账户注册时创建个人工作区和所有者成员关系。订单、订阅、积分、任务和审批等按工作区归属，用户编号用于审计。`db/select.ts` 根据操作选择记录，`db/repo.ts` 只写入新记录、删除的主键和有变化的列。账本余额在工作区内求和，批次按有效期和发放时间使用。后台检索在 `db/search.ts` 内执行筛选、排序、计数与分页。`GET /api/state` 限制工作区明细条数。余额、预占、邀请收益和管理概览由数据库对全部匹配记录聚合，明细截断不改变统计结果。

SQLite 使用立即事务，PostgreSQL 使用可串行化事务，支付前对订单加行锁。D1 在首次读取归属记录时取得工作区版本，在同一原子批次内先校验版本，再写业务记录。每条写入均校验影响行数，失败时整批回滚。

| D1 作用域 | 典型操作 | 一致性检查 |
| --- | --- | --- |
| 单工作区 | 生成、结算、建单、账户和令牌管理、兑换 | 递增本工作区版本。按需复核套餐和配置。兑换限额用条件自增，每人每码只允许一条领取记录 |
| 多工作区 | 返佣、退款、代办工单、调账和审批 | 合并操作者、业务归属人和实际受影响的邀请人，按工作区编号排序，每个版本只递增一次 |
| 全局 | 注册、权限组、商品配置、文章、凭据和投递管理 | 校验并推进 `tenon_meta.updated_at`，同时保护受影响的工作区。全站聚合和维护还校验工作区版本总和及数量 |

新增写入路径时，必须在读取余额、权限、空集合等业务数据前捕获相应版本。工作区只新增、版本只递增，若引入工作区删除或重置，需要同步调整全站聚合校验。只读结果和业务错误在返回前也要通过读窗口校验。只有读窗口失效或批内断言确认回滚时才自动重试，D1 最多重试 64 次。提交结果不明时不得自动重放。不要从滞后的只读副本读取交易数据。

## 模块变更

用当前项目源码和目标库的连接配置运行以下命令，无需备份口令。预演只读，其余命令会按项目结构初始化数据库连接。

```sh
npm run db -- inspect
npm run db -- reconcile --dry-run
npm run db -- reconcile --batch-size 100
npm run db -- reconcile --batch-size 100 --drain
npm run db -- reconcile
```

`inspect` 返回数据库类型、环境、结构版本和行数。当前结构中的表列在 `installedTables`，已移除模块的历史表列在 `retainedTables` 并标注归属，其余表列在 `unmanagedTables`。请单独备份这些未纳入项目结构的自定义表。

`reconcile` 只处理已启用的模块。已有用户且商品目录从未初始化时写入三个默认商品，已有商品保持原样。初始化后清空目录，前台和后台都显示空目录。推广模块按注册时间和用户编号排序，仅给有个人工作区且缺少邀请码的用户分配新码，不追溯邀请关系。空库不写入模块数据。

- `--dry-run` 只预估本次是否需要写入默认商品（`billingSeeded`）及待补码人数（`remainingReferrals`）。与其他参数组合时仍只预演，不建表、不更新游标，`referralsBackfilled` 为 0。
- 单独指定 `--batch-size N` 时只处理一批，N 为 1 至 1000 的整数。加上 `--drain` 后按指定批量逐批提交，直至补齐。省略批量时默认每批最多 200 人，连续处理至完成。
- 每个满批的进度随邀请码一起提交到 `app_config` 的 `module:affiliate:cursor`。中断后重新执行可从上次位置继续，处理到末尾后清除游标。`referralsBackfilled` 是本次新增邀请码总数，`remainingReferrals` 是剩余人数。
- API 自动补齐时每次最多处理 50 人，定时维护每次最多处理 100 人。登录后读取工作区状态时可单独补齐本人的邀请码。批量导入后可手动运行命令核对结果。

从 `minimal` 加装 `billing,affiliate` 后，重新构建并用原数据库启动。已有用户可用原账户下单或邀请新用户，系统不会补发注册赠送的积分。使用邀请码注册的新用户完成付款后，邀请人按当前规则获得佣金。重复执行 `reconcile` 不会重置商品或改写邀请码。

## 加密快照

在与线上版本一致的完整源码目录内执行，使用 Node.js 22.22+（22 LTS）或 24.12+。精简生产镜像不包含 TypeScript 命令源码，可从独立维护环境连接数据库。命令直接读取当前进程的变量，不自动加载 .env 文件。通过安全的密钥注入方式设置 TENON_BACKUP_PASSWORD，使用独立的高熵随机口令，至少 16 个字符。口令与快照分开保管，丢失后无法恢复。

```sh
npm run db -- backup ../private-backups/site-001.tenon
npm run db -- verify ../private-backups/site-001.tenon
```

- 目标父目录需预先创建，并限制为维护人员可访问。备份只创建新文件，拒绝覆盖已有路径。POSIX 系统使用 0600 权限，Windows 需检查父目录 ACL。勿将快照保存到站点静态目录、共享网盘或代码仓库。
- 默认范围 `--scope all` 在同一事务内读取当前结构和已移除模块留下的表。显式指定 `--scope installed` 只备份当前结构，输出中用 `skippedRetainedTables` 列出排除的历史表。两种范围都不包含 `unmanagedTables`。
- TENONDB2 使用带随机盐的 scrypt 派生密钥和 AES-256-GCM 加密认证。文件包含账号、密码摘要、订单、审计、限流计数和加密凭据等隐私数据。对象存储和部署密钥需要另行备份。
- `verify` 可离线运行。它验证加密认证标签、环境和已安装表的列类型、主外键、工作区归属、任务预占及兑换计数。未安装模块的历史表仅检查归属和行格式，重新安装后再做完整校验。输出包括范围及历史表行数。旧版 TENONDB2 未记录范围，按 `installed` 处理。
- 恢复时若历史表有数据且所属模块未安装，命令会列出模块和表并停止。请先安装对应模块，再对空库运行恢复，历史行将与当前结构一起校验和导入。仅在明确放弃这些历史数据时追加 `--skip-retained`，并核对 `skippedRetainedTables`。该参数不会跳过已安装表的校验。
- 恢复时锁定目标库的应用表，核对环境、结构和空库条件，按外键依赖顺序在单个事务内导入。目标库只允许存在初始化元数据。任意一行失败都会回滚本次导入。备份和离线校验需要足够内存容纳数据和校验用的临时库。

## 跨存储迁移

SQLite、PostgreSQL 与 Turso 使用相同的 TenonBox 逻辑备份格式，无需把连接串和令牌写入快照。D1 请使用平台提供的一致性备份和恢复功能，命令行工具不直接连接 D1。

1. 确认源、目标使用兼容的应用版本和相同的沙盒模式。停止写入、定时任务和外部通知投递，安排支付回调暂停或后续重放。记录当前订单、用户、积分和待投递状态。
2. 使用源库连接配置完成备份和离线校验。准备目标空库及所需对象存储，保留源库和原始快照。
3. 将维护进程切换到目标库。生产保持 TENON_SANDBOX 未设置或 false，沙盒快照需显式设置为 true。执行恢复命令。

```sh
npm run db -- restore ../private-backups/site-001.tenon
```

4. 恢复后所有会话和邮件令牌失效。默认撤销 Agent 授权，需重新签发。只有确认快照足够新且不会恢复已撤销的授权时，才在恢复命令末尾追加 `--preserve-agents`。
5. 在隔离环境核对业务记录和对象链接，检查未投递通知、未完成订单及回调事件。确保旧进程不会再次投递或入账。切换服务连接后恢复流量并复核幂等结果。如需回退且目标库已有新写入，先对账并处理新增数据。

## 验证范围

### 关系表运行时

- Node 从 `runtime.node.ts` 调用 `openSQLite` 或 `openPostgres`，传入连接或连接池和环境。Turso 由 openTurso 初始化；调用方负责关闭连接。Workers 默认从 `runtime.ts` 调用 `openD1`，传入 D1 绑定和环境，也可使用 Hyperdrive 绑定选择预迁移的 PostgreSQL。
- 各驱动均提供 `orm` 查询、`count`、`prune` 和 `atomic`。原子写入的每一项包含一条参数化写语句 `query` 和正整数 `expected`。影响行数不符时整批回滚。D1 在批内逐条检查 `changes()`，每条写入额外需要一条检查语句。
- PostgreSQL、Turso 和 SQLite 支持 `transaction`。回调内只通过传入的事务对象执行数据库操作，避免调用同一连接的外层接口。外部请求和文件操作放在事务之外。

`node --import tsx --test src/platform/db/schema.test.ts` 按 `.tenonbox.json` 中的安装清单核对两套表定义。具体表数以该版本的架构检查输出为准。审批归属回填随 `agents` 验证，支付凭证与兑换唯一性随 `billing` 验证。本地 D1 用收件箱记录检查跨工作区版本冲突和全站聚合重试。提供 `TEST_POSTGRES_URL` 后还会在专用测试库中创建随机命名的 schema，测试完成后删除该 schema。测试账户需有建 schema 权限。

### 备份与驱动协议

`node --import tsx --test src/platform/databases.test.ts` 覆盖协议参数、并发写入竞争、限流计数、事务回滚、文件篡改、错误口令、离线校验和空库恢复。备份命令同时验证 `--scope all` 和 `--scope installed`。未安装令牌模块时，恢复测试用工作区成员关系验证外键约束。本地使用 SQLite 与文件型 libSQL 的真实数据库引擎验证；不等同于访问托管 Turso。上线前应在目标服务商的专用测试库验证权限、TLS、并发、配额和灾难恢复过程。

## 在服务器端使用自定义业务表

自建表可放在项目自己的目录，使用标准 Drizzle `sqliteTable` / `pgTable` 定义并由业务自己的迁移创建。具体驱动的 `orm` 可做类型化 CRUD、联表和分页；不要把自建表塞进 TenonBox 内置的受管表清单或从客户端导入连接。若需要关系查询，可用 store.withSchema({ projectNotes, projectNoteRelations }) 为当前连接注册项目表和关系，随后通过 orm.query.projectNotes 调用 findMany 等标准接口。与内置 schema 导出重名会失败。例：

```ts
import { eq } from 'drizzle-orm'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { sqliteStore } from '../platform/local.ts'

const notes = sqliteTable('project_notes', { id: text('id').primaryKey(), title: text('title').notNull() })
const store = await sqliteStore('.data/dev', 'sandbox')
try {
  await store.transaction(async tx => {
    await tx.insert(notes).values({ id: 'hello', title: '初稿' })
    await tx.update(notes).set({ title: '定稿' }).where(eq(notes.id, 'hello'))
  })
  const rows = await store.orm.select().from(notes)
} finally { await store.close() }
```

在应用路由中复用服务端运行时提供的 store，按 store.kind 区分方言后使用 store.orm，上例独立脚本执行并显式关闭。PG 使用 `openPostgres(...).orm` 和对应的 PG 表；D1 的事务入口是 `orm.batch([...])`，不能把交互式事务直接搬过去。Turso 使用 `tursoStore(...).orm`。自建表在 `db inspect` 中标记为 unmanaged；默认 TenonBox 逻辑备份不包含它们，自行备份或使用全库快照。

## 审计归档

自动维护不再按条数删除审计记录。需要导出历史时，在受限的私有目录运行 `npm run db -- audit-archive <新文件.jsonl> --before 2026-12-01`；截止日为 UTC 零点，不含当天。命令以一致的只读快照分页导出操作、执行状态、对象、主体、时间与耗时，不导出请求正文或凭据，不覆盖已有文件，也不从库里删除数据。旧记录的未知字段保持为空。仅在打印成功与行数后使用文件；失败留下的文件可能不完整。归档包含内部标识，请用受访问控制的存储保管。D1 使用经授权的私有本地副本进行同等导出。

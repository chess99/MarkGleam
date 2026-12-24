# TenonBox 开发约定

从项目根目录工作，使用 Node.js 22.22+（22 LTS）或 24.12+ 和根锁文件。先看 `src/product.json` 的 `features`；生成项目还有 `.tenonbox.json`，其中 `modules` 为已安装模块。停用模块与移除模块不同，勿仅凭发行仓库存在某个文件就向裁剪工程添加导入。

## 按任务选指南

| 要完成的工作 | 从哪里开始 |
| --- | --- |
| 新增一个英文和简体中文均可直接访问的公开页面 | [公开页面](skills/tenon-public-page/SKILL.md)：路由、无脚本正文、索引与窄屏验收 |
| 修改文章草稿、发布图片或私密工单截图 | [编辑与私有文件](skills/tenon-editorial-media/SKILL.md)：模块条件、可见范围、单独恢复对象字节 |
| 准备发布、接入外部服务或改动数据库 | [发布核验](skills/tenon-release-check/SKILL.md)：Node / workerd、测试接收端、历史数据恢复及哪些结论仍待验证 |

## 改动落在哪里

- `src/domain` 定义业务规则与操作。先明确输入、所有者、读写、审批与重复请求的结果；不能只靠隐藏按钮鉴权。对新增操作用匿名、普通用户、管理员和令牌做正反测试并更新接口约定。审批执行时复核当前权限；模拟服务在正式模式下必须失效。授权、HTTP、数据库和外部回执在 `src/platform` 检查。事务可能重试，内部不得发邮件、请求服务商或写文件。支付以验签且与订单匹配的服务端回执为准，不依据浏览器回跳发放权益。
- `src/ui` 做页面与交互，`src/components/ui` 放无业务状态的基础组件，`src/routes` 接入 Start 路由。对外页面只写帮助用户完成任务的文案；维护说明用中文，放开发文档。
- 发行仓库添加受管文件，登记到 `cli/files.mjs`；模块独占的路由、实现与测试还要登记到 `src/contracts/modules.ts`。共享文件的模块导入遵循现有 `@only` / `@module` 裁剪标记。生成项目的自建文件无需加入发行清单；不要手改文件指纹或生成的路由树。所有权与升级冲突处理见[项目生成和升级](docs/cli.md)。

## 二次开发与发布

- [立项和首跑](skills/tenon-project-kickoff/SKILL.md)、[业务模块和 Drizzle](skills/tenon-business-module/SKILL.md)、[Cloudflare 部署](skills/tenon-cloudflare-deploy/SKILL.md)、[安全和审美审计](skills/tenon-quality-audit/SKILL.md)和[跨站运维](skills/tenon-remote-operations/SKILL.md)都有可执行检查。标准 IDE 入口指向这些指导；真实敏感动作始终保留现场审批。
- 自定义业务表写在项目自有目录，分别定义 PG 与 SQLite 系方言；从服务端 store 取 ORM，关系查询用 `withSchema`。D1 使用 batch，不在事务中调用 HTTP 或做文件 I/O；自建表单独备份。参考 [数据库指南](docs/databases.md)。
- 不从浏览器导入服务端驱动，不在生产请求内做 DDL，不把日常测试密钥当生产配置，不凭客户端回跳确认支付。所有写操作都需要明确角色、归属、幂等及失败处理。

## 提交前

本机 `npm ci` 后用 `npm run dev` 开发，不对外开放沙盒。改动先跑相关用例；合入前执行 `npm run check:arch`、`npm test`、`npm run build`，核对 Worker 构建与实际运行的范围见发布核验。界面要在桌面和手机宽度，用中英文和明暗主题走一遍主要动作。只在独立的、本机可丢弃数据上运行写入式验收；不用生产凭据、真实客户文件或外部通知地址。

默认用当前分支。提交前查看 `git diff --staged`，只提交本次已验证的改动；使用项目原创内容或许可明确的材料。数据库、密钥、构建输出和测试账户不进版本库。


### 主目录验收清单

合入本机主分支后，在 TenonBox 根目录用 Node 22 LTS 重新运行下列命令，不复用隔离工作树的安装状态或结果。只使用合成资料和隔离沙盒；浏览器需要先安装 Chromium，或明确选择本机受支持的 Chrome / Edge。

```sh
npm ci
npm run check:arch
npm run typecheck
npm test
npm run build
npm run build:worker
npm run test:e2e
```

预发布另行验证托管服务、付款商户和 OAuth 的真实配置。把跳过项与失败项列明，未验证不标成通过。

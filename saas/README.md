# 账户、订单与管理后台

本目录以 [TenonBox v0.5.0](https://github.com/chess99/TenonBox/releases/tag/v0.5.0) 的应用源码为基线，已同步至上游提交 `4fa7f26` 的账户、页面权限、交易后台和移动导航修复，另同步了 `0e57d91` 的弹窗、列表和路由交互修复。编辑器入口、语言路径、主题偏好及产品文案由本站维护。首跑无需访问上游仓库，依赖由根目录 npm workspace 安装。

## 站点边界

| 功能 | 入口 |
| --- | --- |
| 站点配置 | [product.json](src/product.json) 选择买断商品、支付渠道、邮箱验证码和公开页面。启用计费、兑换码、工单和推广。仅使用 Creem 收款 |
| 开发者工具 | 保留 `agents` 管理能力，不开启 `personalApiKeys`。仅管理员可使用访问令牌和 API 控制台。普通账户的历史令牌及其待审批请求无法执行，购买 PRO 不改变管理权限 |
| 编辑器、预设、导出 | [前台源码](../src) 独立构建。三个语言版本共用同一账户与订单 |
| 开发服务 | [编辑器入口](../scripts/editor-dev.ts) 与 TanStack Start 共用 Vite 服务。开发沙盒使用本机 SQLite |
| 页面与发现 | [站点](src/site)、[文档](src/documents)、[路由](src/routes)。公开工具优先由 Worker 静态资源处理。账户页和后台提供中文与英文 |
| 用户与权益 | [身份服务](src/platform/identity)、[计费](src/modules/billing)、[兑换](src/modules/redeem)。前台只依赖 [AccessSnapshot](src/modules/billing/contracts/access.ts) 和同源 HTTP |
| 数据库 | [版本迁移](migrations) 与 [Drizzle 表定义](src/platform/db)。生产只使用独立 D1。保留上游未启用的可选模块源码和登记表，停用的业务不提供应用入口 |
| 发布 | [Worker 打包](../scripts/assemble-worker.mjs) 把前台的 `editor-assets/` 和静态页面合入 `.output-worker/public`。账户资源使用 `assets/`，文件重名时构建失败 |

订单归属、金额、回执、退款与有效权益由服务端核验。作品的渲染与下载在本地执行，客户端显示的付费功能无法阻止用户自行修改前端。新增需要强制授权的服务端能力时，须在处理请求的事务内重新核验身份和权益。

## 永久会员与限时权益

在后台「用户 → 查看详情 → 赠送会员」可以给任意账户（含管理员本人）赠送 PRO。默认选择「永久有效」，临时开放时改选「指定天数」。已开通永久版的账户不再显示赠送入口。有待付款订单时，先完成付款或确认关单，再决定是否赠送。

已付买断订单或永久赠送均令 `/api/access` 返回 `entitlement: "lifetime"`。永久赠送通过 `billing.gift` 提交 `{userId, planId, lifetime: true}`，记录为 `source: "gift"`、`expiresAt: null`，不会生成订单、积分或推广佣金。限时赠送沿用 `memberDays`，与永久选项互斥。会员码、试用及历史赠送按原有期限生效。

永久赠送同步自 TenonBox 提交 `debcf20`。发布前按[部署说明](../docs/cloudflare-deployment.md)应用 [billing.v2 迁移](migrations/0003_lifetime_gifts.sql)。迁移保留历史到期日。所有服务升级后再发放永久会员，旧版无法识别无到期日的赠送。

## 独立工具前台

站点只维护一份商品配置。编辑器通过 [账户接口](../src/lib/account.ts) 读取服务端判定的 `entitlement`，通过 [支付接口](../src/lib/checkout.ts) 核价、复用订单或恢复收银台。会员判断、促销核价和支付结算仍由计费模块负责。[公开页请求](src/platform/editor.server.ts) 在首页与定价页复用来源记录，读取匿名报价时不带买家 Cookie。[三语政策](../src/data/policies.json) 同时提供静态页和站内文档的正文。

订单、后台、会话、工单与推广共享同一 D1。编辑器内容始终留在浏览器。修改站点文案、路径和报价时优先更新产品配置、站点入口和项目测试，避免在模板的身份、账务或支付模块中硬编码产品判断。

## 新增业务

纯浏览器功能放在根目录 `src/`。账户服务需要持久化新的领域对象时，先在 [项目清单](src/contracts/project.json) 声明归属，按需实现 [领域](src/domain/project.ts)、[存储](src/platform/project.ts) 与 [界面](src/ui/project.ts)。目前没有项目私有业务表，编辑器预设在本机保存。服务器的交易事务可能重试，网络请求应放在事务外。

对已有结构的变更应增加版本并提交下一份 SQL。不要重写已应用的初始迁移。生产环境先备份并在独立库验证，详见[部署说明](../docs/cloudflare-deployment.md)。

## 同步上游

上游的示例产品、演示素材与测试夹具已移除。站点维护自己的入口、付款页面、授权回跳、帮助内容、部署配置和产品回归。上游的 `src/modules/`、`src/platform/` 和 `src/integrations/` 保持原有相对位置。业务配置优先留在对应的产品入口。

先阅读目标版本的变更记录与升级说明，在单独的上游检出目录中核对两个版本之间的差异。例如查看收款修复可用 `git diff v0.5.0 <目标版本> -- src/modules/billing`。只在业务仓库应用选定的改动，检查所需的契约、配置和迁移。回归通过后更新本页基线。许可证与归属见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE)。

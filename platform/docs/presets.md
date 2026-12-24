# 产品预设

编辑 `src/product.json` 更换公开品牌和首页，重启开发服务或重新构建后生效。该文件随前端资源发布，不得放置凭据。图标和分享图的替换方式见[品牌素材](ui.md#品牌素材)。可用 `src/product.ts` 导出的 `product` 和 `enabled(feature)` 判断模块。服务端同时约束业务操作、令牌、MCP、回调入口和 OpenAPI。

| 预设 | 首页 | 功能 |
| --- | --- | --- |
| launch | /welcome | 会员服务首页，billing、support |
| directory | /welcome | 项目目录首页，showcase、billing、content |
| minimal | /docs | 账户与基础页面 |
| saas | /pricing | billing、affiliate、support、agents |
| studio | / | 全部模块 |
| content | /blog | content、showcase、billing |
| api | /docs | billing、agents、support |

`ai`、`showcase`、`affiliate` 依赖 `billing`。关闭模块不会删除已有数据或清理已签发的授权。生产切换前应先结清订单和待处理事项，并按需撤销令牌。升级时保留本地的 `src/product.json`，不会重置品牌或功能。

## 创建品牌首页

```sh
node cli/tenonbox.mjs create ./my-site --preset launch --brand "Field Notes" --brand-zh "野外手记" --blocks story,workflow,faq
node cli/tenonbox.mjs create ./my-directory --preset directory --brand "Atelier" --blocks workflow,faq
```

创建时指定品牌还会生成首字图标和带品牌名的分享图；这些素材归项目所有，升级时保留。新版预设首页均保留主标题与注册按钮，`blocks` 控制可选说明区块的顺序及取舍：story（说明）、workflow（使用流程）、faq（常见问题）。生成后可在 `src/product.json` 改顺序或置空；旧配置没有该字段时采用默认排列。关闭展示模块后不再显示投稿和目录的承诺；关闭支付后不再链接定价。要自定义首页主文案，在同一文件添加 `"launchCopy":{"title":["中文标题","English title"],"summary":["中文简介","English description"]}`；此配置也用于分享摘要。自主编辑的介绍需与实际启用的模块一致。切换中英文及明暗主题可预览两套布局。已有预设的默认首页不变。

## 模块边界

`src/contracts/modules.ts` 中的 `core` 记录公共表和操作，`modules` 逐项列出模块依赖、SQL 表名、领域操作、前端入口、专属源码与 npm 包。CLI 添加和移除功能时读取 `deps`。令牌签发、撤销及审批决定由平台单独处理，列在 `platformActions`。文章详情沿用 `/blog` 的开关。

## 物理分发范围

根仓库始终保留 7 个模块和全套测试。生成目录的 `.tenonbox.json` 用 `modules` 记录已安装的模块，`src/product.json` 的 `features` 只允许启用其中的模块。使用 [CLI](cli.md) 添加或移除模块，避免手工改动安装清单。

每个生成项目可执行 `npm run check:arch` 查看实际表数、操作和模块路由数。`npm ci` 按该项目裁剪后的根锁文件安装。

核心表覆盖注册来源、业务账户、Better Auth 身份与会话、注册邀请、工作区、角色、配置、审计、幂等、通知和迁移记录。纯内容站额外包含文章、草稿修订和插图的元数据；需要工单可再加 `--with support`。内容与 AI 模块共用 `react-markdown`，同时裁掉两者才移除此依赖。生成项目按实际安装模块核对空库表名；模块路由不含核心公共页面。

`schema_migrations` 随核心分发。工作区版本和角色更新时间适用于所有预设，审批归属迁移只随 `agents` 安装。移除模块后旧库保留历史记录，使用 `npm run db -- status` 只读核对。品牌、站点文案和图标属于 `starter`，切换模块不会用发行版覆盖定制内容。详见[文件归属与升级](cli.md#升级)。

独占文件及各模块的单测和浏览器用例由 `src/contracts/modules.ts` 声明。`cli/files.mjs` 登记全部分发文件，保留核心测试，排除发行专用的验收脚本。共享 TypeScript 入口中的单行使用行尾 `// @only 模块名`，连续区段用独立的 `// @module 模块名` 和 `// @end`，JSX 子节点用同义的 JSX 注释。标记直接围住完整导入、注册项、语句或组件。保留的代码仍是普通 TypeScript，可在没有发行源时继续移除模块。两种数据库方言都要同步标记，并通过架构检查验证。

品牌首页的功能入口、可信信息、可购套餐和底部行动区随当前模块/渠道显示；停卖商品不出现在首页。默认可信信息指向站点自身的更新和隐私记录，不会生成虚构评价。仅在取得公开引用授权时，才在 `src/product.json` 设置 `launchTestimonial`（`author` 为真实署名，`quote` 为中文及英文两段原话或经同意的译文）；移除此配置即可撤下引用。

## 已有工具前台接入

使用 CLI 生成独立的 D1 项目，将生成目录、锁文件和 `.tenonbox.json` 一起提交。在 `src/product.json` 中按需加入以下公开字段。既有编辑器可作为同一 Worker 的静态资源交付，账户页和管理后台继续使用 Start 路由。外层站点要为其静态页面保留原路径和独立构建资源，避免覆盖平台文件。

```json
{
  "lifetime": { "id": "pro-lifetime", "name": "PRO", "price": 1500 },
  "paymentChannels": ["creem"],
  "emailOtp": true,
  "selfServiceDeletion": true,
  "externalApp": {
    "home": ["/", "/en/", "/ja/"],
    "pricing": ["/pricing/", "/en/pricing/", "/ja/pricing/"],
    "privacy": ["/privacy/", "/en/privacy/"],
    "terms": ["/terms/", "/en/terms/"]
  }
}
```

- `lifetime` 适用于全新单商品站。商品编号是长期权益标识，上线后不改。首次初始化按美元分写入，后续在后台改名、调价或下架。只对在售新订单生效。永久权益以此商品的已付订单为准。赠送、会员码和试用使用独立的到期日，不生成积分。买断站不要启用依赖积分消费的 AI 功能。
- `paymentChannels` 在服务端限制渠道。已有交易的站点变更前要考虑原渠道回执和退款。独立前台使用 `GET /api/access` 读取本人订单、限时会员、在售商品、站点公告、登录能力与 Creem 或本地沙盒入口。浏览器先调用 `billing.checkout` 提交报价，再用订单号请求渠道会话。不得根据回跳参数授予权益。
- `POST /api/payments/cancel` 接收 `{orderId}`。只允许本人取消未绑定的待付款订单或经查证仍待付的 Creem 买断订单。已发出的收银台无法远程作废，购买者应丢弃旧链接。签名验证通过的迟到付款仍入账。
- `externalApp` 路径按中文、英文排列，定价可额外指定日文。站点外层负责提供这些同源路径。平台后台仍使用 `/zh/admin` 和 `/admin`。
- 分发单测在独立进程中通过 `tests/template-fixture.mjs` 使用标准多商品、多渠道样本，保留项目实际模块开关。定制站还应另跑自己的真实配置测试，覆盖普通用户、运营权限、支付与退款，并用合成商户响应代替外部请求。

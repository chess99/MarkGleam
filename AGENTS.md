# MarkGleam 开发指南

从根目录执行 `npm ci` 和 `npm run dev`。使用 Node 22.22+ 或 24.12+，只维护根目录的 `package-lock.json`。默认使用当前分支。每轮实现、验证和文档完成后，核对 `git diff --staged`，只提交本轮自己的改动。

## 修改位置

- 编辑与导出在 `src/`。页面入口为 `App.tsx`，工具目录在 `src/data/toolPages*.json`，组件在 `src/components/`，文件和导出处理在 `src/lib/`。界面面向创作者，中文、英文和日文同时更新。公开页面还要核对静态 HTML、canonical 和多语言链接。
- 品牌、买断商品与回跳路径在 [saas/src/product.json](saas/src/product.json)。定价卡片和结账使用同一份实时快照。仅使用 Creem 的一次性美元商品，三种语言共用价格。修改价格时同时检查已建库的商品、待付款订单和构建出的结构化数据。政策正文保存在 `src/data/policies.json`。
- 编辑器通过 [账户适配](src/lib/account.ts) 和 [付款适配](src/lib/checkout.ts) 访问同源 API。[AccountProvider](src/components/AccountProvider.tsx) 是编辑器判断 PRO 的入口。禁止把登录凭据、兑换码或会员状态写进本地作品和导出预设。预设、正文、图片和导出文件留在浏览器。
- 身份、账务和后台由 [saas](saas/README.md) 提供。普通编辑功能不需要新建服务端表。确需服务端业务时使用项目入口和版本迁移。保持同源校验、权限、所有权、幂等和签名回执测试。重复回调不得重复开通权益。
- 排查涉及 TenonBox 的问题时，对照同级仓库 `../TenonBox` 的实现。若根因在 TenonBox 的共用代码，两个仓库都要修复，分别验证并提交。MarkGleam 特有的适配和样式留在本仓库。
- 单元和集成测试使用合成账户。临时数据库与真实绑定隔离。禁止将真实配置、浏览器跟踪、文档或订单写入版本库。

## 验收

先运行对应单测。提交前执行 `npm run lint`、`npm run typecheck:worker`、`npm test`、`npm run test:saas`、`npm run worker:dry-run` 和 `npm run test:worker`。随后运行 `npm run test:e2e`，它使用上一步生成的合并产物。检查[发布测试](docs/release-quality-audit.md)与[部署流程](docs/cloudflare-deployment.md)。仅在明确授权的范围内推送、迁移生产库或部署。

# MarkGleam 账户与运营平台

这是由 TenonBox CLI 生成的 TanStack Start 项目。请在 [MarkGleam 根目录](../README.md) 运行 `npm run setup` 和 `npm run dev`。本目录独立运行只提供平台路由，不提供完整编辑器。发布、联调和模板升级见 [部署与验收](../docs/cloudflare-deployment.md)。

- [产品配置](src/product.json) 定义在用模块、买断商品、收款渠道和前台路径。后台调价只更新数据库。
- [身份服务](docs/identity.md) 管理邮件、OAuth、会话和邀请。
- [运营权限](docs/roles.md) 说明站点管理员与委托角色的权限边界。
- [支付渠道](docs/providers.md) 记录商品、查单与退款要求。本站仅向买家提供 Creem。
- [平台测试](../tests/instance/product.spec.ts) 使用临时账户操作真实页面。[商户协议测试](tests/markgleam.test.ts) 使用临时 D1 和模拟网络响应。

`.tenonbox.json` 记录受管文件。先修改发行源，再通过 CLI 升级通用能力。产品专属文件和初始配置由本项目维护。

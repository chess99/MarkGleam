---
name: tenon-public-page
description: 为 TenonBox 新增或调整可索引的双语公共路由，验证两种语言的首屏正文、发现入口及手机布局。
---

# 增加双语公开页

以新增独立的 `/guide` 为例。先确认这是允许匿名访问和索引的页面。登录、管理、订单、编辑预览和草稿不进入这条流程。

1. 从 [terms 路由](../../src/routes/terms.tsx) 看同一个文件路由如何接上 `pageLoader` 与 `routeHead`。按新路径创建文件，页面使用 `DocumentPage`、项目的语义色和本地组件。写真实的中英文标题、正文及可点击的下一步。语言前缀由路由层统一处理，不另建一份 `/zh/guide` 组件；站内导航用路由链接。不要手改 `routeTree.gen.ts`。
2. 在 [SEO 数据](../../src/platform/seo.ts) 登记两种语言的标题和适当的摘要，使 `pageInfo` 将它认作公开页。沿用已配置站点的 canonical、语言互链和 `x-default`。检查 [公开发现入口](../../src/platform/api.ts)：同一页面应进入 sitemap 与 llms.txt，各语言只出现一次。给读者一个能找到的站内链接。
3. 如果页面属于可选模块，先核对 `src/product.json`；仅在模块启用时显示链接并开放发现，移除模块后不能留下静态导入。发行源的新文件需要登记分发与模块归属；普通生成项目中的自建页无需登记。

**本地验收。** 在装好根依赖和 Playwright Chromium 的项目中运行 `npm run build`，再运行下面的测试。命令不指定 URL，Playwright 自建本机空白沙盒。默认样本是所有预设都有的 `/terms`。将三个变量换成新页真实路径和两个可见的一级标题：

```powershell
$env:TENON_PUBLIC_PATH = '/guide'
$env:TENON_PUBLIC_H1_EN = 'Guide'
$env:TENON_PUBLIC_H1_ZH = '使用指南'
npm run test:e2e -- tests/public-page.spec.ts
```

测试关闭 JavaScript，直接读取两种语言的服务端页面，检查 H1、语言、索引指令、canonical、alternate、sitemap、llms.txt 和 375px 布局。可原样重复；不会发布内容。测试结束后在该终端清除三个变量，或使用一次性终端。最后用启用 JavaScript 的浏览器从站内链接进入，键盘切换语言、主题并返回；检查正文或表单是否仍可使用。涉及运行时分歧再分别走 Node 和本地 workerd，见[发布核验](../tenon-release-check/SKILL.md)。

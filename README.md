# MarkGleam

一个在浏览器中运行的结构化内容视觉工作台。支持 Markdown、代码、Mermaid、LaTeX 和 README；免费版支持不限次数的无水印导出。PRO 永久版支持个人品牌署名、创作者样式和跨设备预设。

## 功能

- GitHub Flavored Markdown、代码高亮、KaTeX 数学公式和 Mermaid 图表
- 八套免费内容主题、独立界面明暗模式、自定义字体、背景、画布尺寸和作用域内自定义 CSS
- PNG、JPEG、WebP、SVG、PDF、剪贴板和长图分片 ZIP
- Markdown 长图、小红书长文图片、PDF、Mermaid、公式、代码、GitHub README 和批量转换专用页面
- 专用页面提供当前工具推荐设置；全局样式与导出设置可一键重置并撤销
- X、LinkedIn、微信公众号头图等画布预设；PDF 支持页眉、页脚和页码
- Markdown 文件、图片拖放导入和浏览器本地自动保存
- 简体中文、English、日本語界面；首次访问跟随浏览器语言，主动选择后记住偏好
- 默认展示 MarkGleam 署名。在画布或导出面板选择「无水印」即可免费关闭
- 个人品牌署名、8 套创作者主题、12 款光影背景、装裱、背景图渐隐和 PDF 品牌封面与页眉均可先编辑和预览。导出这些效果需要 PRO。隐藏效果或按免费样式导出会保留原有参数
- 批量编辑的文件保留在原标签页。升级时会另开标签页，付款后切回原页即可继续导出

## 保存与复用样式

在「主题 → 我的预设」输入名称，选择「保存在本机」或「保存到云端」。下次点击预设名即可应用，无需替换正文。重复保存同名预设时需要确认覆盖。

- 本机预设保存在当前浏览器。导入 JSON 也仅写入本机。JSON 上限为 32 MB，可能包含启用的个人署名、配图和本机字体，分享前请检查个人信息和字体授权。
- PRO 账号可以跨设备使用云端预设。每个账号最多保存 20 套预设、20 张图片，图片合计 15 MB。云端保存样式、启用的署名、头像和背景图。自定义字体留在本机。
- 正文、文件名、自定义 CSS、PDF 页眉页脚和封面文案不随预设转移。PRO 到期后仍可读取、下载和删除已有的云端预设。

## 本地开发

使用 Node.js 22.22+ 或 24.12+ 和 npm。从根目录启动，编辑器与账户服务共用一个端口。

```sh
npm ci
npm run dev
```

打开 [编辑器](http://127.0.0.1:5173/) 或 [定价页](http://127.0.0.1:5173/pricing/)。本地沙盒提供验证码和模拟支付，第一位注册用户可打开[管理后台](http://127.0.0.1:5173/zh/admin)。仅在回环地址使用开发服务器。构建与发布前检查见[验证清单](docs/release-quality-audit.md)。

## 代码导览

- 工作台、导出、语言和预设界面位于 [src](src)。云端预设服务在 [presets](saas/src/modules/presets)。品牌和商品配置见 [product.json](saas/src/product.json)。工具目录、三语 SEO 和发布路径见[页面清单](docs/seo-product-roadmap.md)。
- [saas](saas/README.md) 集成 TenonBox 0.5.0，提供身份、买断、退款、兑换、工单、推广、权限与后台。根目录使用一份 npm 锁文件。编辑器通过同源 HTTP 读取 [AccessSnapshot](saas/src/modules/billing/contracts/access.ts)，以服务端返回的权益决定界面功能。
- [账户](src/components/AccountProvider.tsx) 负责首次加载、登录变化、过期和标签页同步。[结账](src/lib/checkout.ts) 在建单前核价，已发起的交易沿用原单号、币种和渠道。编辑器、定价、登录弹窗支持中英日，账户详情和管理后台支持中英文。

三语定价页共用 [Creem 一次性美元商品](saas/src/product.json)，初始首发价 USD 15，参考价 USD 29。已建站点从后台调价。首次购买后 14 天内可申请全额退款。客服与隐私请求请联系 [support@markgleam.com](mailto:support@markgleam.com)。

[隐私政策](https://markgleam.com/privacy/) · [服务条款](https://markgleam.com/terms/) · [退款政策](https://markgleam.com/refund-policy/)

## 浏览器限制

- 复制图片依赖 `ClipboardItem` 和安全上下文，不支持时会自动下载 PNG。
- 远程图片受原站 CORS 策略约束。将图片下载到本地后拖入编辑器最可靠。
- “自适应长图”分片用于规避浏览器画布上限，每张高度会随内容变化；“固定页面”会补齐为统一高度。两种模式都优先在内容块之间分页，品牌署名只出现在最后一张。
- 本地上传的图片和字体保存在 IndexedDB；Markdown 与设置保存在 localStorage。

## 小红书长文图片

顶部“小红书长文图片”工具会把 Markdown 按内容块分页，默认导出一组 `1080×1440`、`1×` 的 PNG 并打包为 ZIP。预览中的虚线和页码表示每一页从哪个标题、段落或表格开始；独立一行的 `<!-- pagebreak -->` 可以手动开始新页。

下载后需要先解压 ZIP，再按文件名顺序从小红书“上传图文”选择 PNG。该产物不是小红书原生“写长文”工程，不能直接导入原生编辑器。右侧普通“小红书图文”画布只设置 `1080×1440` 的最小画布，适合单张内容，不会自动把长文变成固定页面。

## 设置恢复

每个专用工具页都在右侧显示该工具的推荐画布与导出设置。例如，小红书长文图片会恢复为 `1080×1440`、`1×`、固定分页和 ZIP；Markdown 长图会恢复为自适应长图、`2×` 和 ZIP；Markdown PDF 会恢复为 A4 与 PDF。恢复工具推荐设置只修改该工具负责的画布与导出选项，会保留主题、排版、署名、自定义 CSS 和文件名。

“重置全部样式与导出设置”会恢复全局主题、画布、导出选项与高级样式，保留去水印偏好和个人品牌信息；在专用工具页内仍会保留该工具的推荐输出契约。两种操作都不会修改正文、各类草稿、界面语言、明暗模式、代码语言或界面布局，并可在底部提示中撤销。

## Cloudflare Workers 部署

`npm run build` 生成同一 Worker 的静态资源和服务端入口。公开站点使用 `https://markgleam.com/`，账户、订单和管理后台使用同一套独立 D1。`npm run worker:dev` 启动本地 D1 沙盒。推送仅触发验证，正式环境的迁移和部署由手动工作流执行。配置与回滚见[Cloudflare 部署说明](docs/cloudflare-deployment.md)。

## 访问统计

在隐私政策页可分别设置访问来源统计、邀请归因和第三方统计。只有用户主动允许后，正式域名才会接入 Google Analytics 4 与百度统计。授权保存在当前浏览器中，有效期 180 天。开发和预览环境、带查询参数的页面、政策页及开启全局隐私控制的浏览器不加载这两个脚本。

- 默认 GA4 Measurement ID：`G-XRTY7G7G3Y`
- 默认百度统计站点 ID：`4c713833827d4fad6f6bc4800c163cee`
- 自定义事件涵盖定价浏览、登录入口、开始结账及导出结果，排除文档正文、文件名、账号及订单号

如需在其他部署环境覆盖默认统计配置，可在构建时设置：

```bash
VITE_GOOGLE_MEASUREMENT_ID=G-XXXXXXXXXX
VITE_BAIDU_ANALYTICS_ID=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

## 隐私

Markdown 正文、字体、文件名和导出文件在浏览器内处理。只有主动保存到云端的预设样式及配图会同步到账号。加载远程图片时，浏览器会直接向图片原地址发起请求。服务器保存账号、登录会话、会员权益、订单及注册事件。邮件服务商处理登录邮箱和验证码，支付服务商处理结账及回执。

普通用户可在账号菜单退出登录，或在「登录与安全」中确认注销。注销会销毁登录身份，保留必要的账务与审计记录。注销会移除云端预设及配图，本机草稿和预设仍会保留。页面访问范围与回归用例见[页面验收清单](docs/page-visibility.md)。

## PDF 与打印

- **保留样式 PDF**：把主题预览按页生成图片型 PDF，适合分享和保留视觉效果；文字会转为图片。
- **打印 / 可搜索 PDF**：使用浏览器原生分页，默认采用白底、11pt 正文和省墨配色；文字可搜索、复制，可直接选择打印机或另存为 PDF。
- “100 页以上优先快速导出”仅影响保留样式 PDF：开启后会适度降低清晰度以显著缩短耗时、减小文件，关闭后严格使用所选清晰度和图片质量；100 页以下不受影响。
- A4/Letter、纵向/横向、页边距和 `<!-- pagebreak -->` 同时适用于两种模式；`---` 始终是普通水平分隔线。
- 历史更新页面保留直接访问地址 `#/changelog`，不占用产品内的帮助菜单。

打印实现、浏览器行为和已知边界见 [打印工作流说明](./docs/printing.md)。

## 许可证

MarkGleam 源代码采用 [Functional Source License 1.1，MIT Future License（FSL-1.1-MIT）](./LICENSE)。你可以查看、复制、修改和再分发代码，并将其用于内部使用、非商业教育、非商业研究等非竞争性用途。

在每个版本发布后的两年内，不得将该版本作为能够替代 MarkGleam、替代版权方基于 MarkGleam 提供的产品或服务，或提供相同及实质相似功能的商业产品或服务向他人提供。每个版本发布满两年后，该版本自动获得 MIT 许可证授权。需要竞争性商业使用授权时，请联系版权方。

MarkGleam 为源码可见软件。此前按 MIT 许可证发布的版本继续适用原有许可。

引入的 TenonBox 代码沿用 [Apache-2.0 许可](saas/LICENSE) 和[归属声明](saas/NOTICE)，Manrope 字体遵循 [SIL Open Font License](public/fonts/Manrope-OFL.txt)。

MarkGleam 名称、Logo、产品标识及其他品牌资产不随源代码授权；除注明软件来源外，许可证不授予使用这些品牌资产的权利。

## English

MarkGleam is a local-first workspace for turning Markdown, code, diagrams and formulas into share-ready visuals. PRO Lifetime adds custom signatures, reusable presets, eight creator themes, gradients and branded PDF covers. Documents and exports stay in your browser. Run `npm ci && npm run dev` to start. The editor and the TenonBox account service deploy together on one Cloudflare Worker.

## License

TenonBox code retains its [Apache-2.0 license](saas/LICENSE) and [notices](saas/NOTICE). The bundled typeface is distributed under the [OFL](public/fonts/Manrope-OFL.txt).

MarkGleam is licensed under the [Functional Source License 1.1, MIT Future License (FSL-1.1-MIT)](./LICENSE). Competing commercial use is prohibited for two years after each version is released; that version then becomes available under the MIT License. MarkGleam names, logos, product identities, and other brand assets are not licensed with the source code. Versions previously released under the MIT License remain available under their original terms.

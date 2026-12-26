# MarkGleam 公开页面与路由

工作台、九个工具、定价页和三份政策各提供中英日版本，共 42 个静态页面。工具元数据在 [toolPages.json](../src/data/toolPages.json) 与 [日文词条](../src/data/toolPages.ja.json)，定价文案在 [pricing.json](../src/data/pricing.json)。定价路径和初始金额取自[商品配置](../saas/src/product.json)。政策正文见[三语政策](../src/data/policies.json)。

## 目标

每个可索引 URL 都必须对应真实可用的工具状态、独立示例和清楚的限制说明。首页介绍统一工作台，`/markdown-to-image/` 承接 `markdown to image`、`markdown to png`、`md to image`、`markdown screenshot` 等高度重合的核心词。

## 页面范围

### SEO 与路由基础

- 中文默认路由、`/en/` 英文路由与 `/ja/` 日文路由；首次访问按浏览器语言进入对应版本，主动选择后记住偏好。
- 为每个工具页提供独立 title、description、canonical、hreflang、Open Graph 和 WebApplication 结构化数据。
- 构建时生成包含可读正文的静态 HTML，不能只依赖客户端修改 meta。
- 更新 sitemap，并保证直接访问深层 URL 时可以加载应用。

### 工具页与真实功能

| 路由 | 搜索意图 | 必须提供的实际差异 |
|---|---|---|
| `/` | 结构化内容视觉工作台 | Markdown、代码、Mermaid、LaTeX 等模式入口与统一工作台 |
| `/markdown-to-image/` | Markdown 转图片 / PNG | 完整 Markdown 编辑、预览和多格式导出 |
| `/markdown-long-image/` | Markdown 长图 | 长图画布、分片高度和 ZIP 导出预设 |
| `/xiaohongshu-long-article/` | 小红书长文图片 | 按内容块拆分 1080 × 1440 固定页面，提供裁切预警和 ZIP 导出 |
| `/pricing/` | 购买与订单恢复 | 三语共用美元报价，展示付款状态、权益和售后说明 |
| `/privacy/`、`/terms/`、`/refund-policy/` | 隐私、条款和退款 | 联系邮箱及首次购买后 14 天退款规则 |
| `/markdown-to-pdf/` | Markdown 转 PDF | A4/Letter、方向、边距、页码、页眉页脚、分页预览说明 |
| `/mermaid-to-image/` | Mermaid 转图片 | 直接粘贴 Mermaid 源码，不要求手动加 Markdown 围栏 |
| `/formula-to-image/` | LaTeX / 公式转图片 | 直接粘贴公式，自动包装为 KaTeX 块 |
| `/code-to-image/` | 代码转图片 | 直接粘贴代码、选择语言、保留语法高亮 |
| `/github-readme-to-image/` | GitHub README 转图片 | 从公开 GitHub 仓库、README 或 raw URL 拉取并修正相对资源地址；分支名含 `/` 时优先使用仓库地址或 GitHub 复制的 Raw 地址 |
| `/batch-markdown-to-image/` | 批量 Markdown 转图片 | 多文件导入、逐个渲染并打包为 ZIP |

英文和日文页面使用相同 slug，分别以 `/en/`、`/ja/` 为前缀。三个语言版本通过 hreflang 互相声明，不另外创建 `md-to-image`、`markdown-screenshot`、`markdown-to-jpg` 等同义词 URL。

### 画布与导出增强

- 补充 X、LinkedIn、微信公众号头图等社交最小尺寸预设；内容超出时画布增高，不裁掉正文。
- PDF 增加页码、页眉和页脚配置；继续保留可搜索的浏览器打印 PDF。
- 批量转换默认输出 PNG ZIP，单个文件失败时给出文件名和原因，不影响其他文件。

## 明确不做

- 不创建只有标题不同的 PNG、JPG、WebP、SVG 页面；这些格式由首页统一承接。
- 渲染和导出在浏览器内完成。账户和交易 API 不接收用户文档。
- 不抓取私有 GitHub 仓库，也不要求用户输入 Token。README URL 导入只处理公开资源。

## 文案标准

- 工具在说明之前可直接使用。
- 不写“在数字化时代”“无论你是……”一类填充句。
- 每页只解释该模式的操作、适合场景、已知限制和隐私边界。
- 示例必须可以在当前页面真实渲染；不伪造用户案例、搜索量或性能数据。
- 中文、英文和日文都以短句为主，但保留必要的技术术语。

## 验收标准

- 所有列出的中文、英文与日文 URL 都能直接打开、刷新和返回正确的页面标题。
- Mermaid、公式和代码页面的编辑器接收原始输入，预览中不显示自动包装语法。
- GitHub README 导入覆盖仓库 URL、blob URL、raw URL和无 README 的错误提示。
- 批量导出生成 ZIP，文件名经清理且不会相互覆盖。
- PDF 页码和页眉页脚不会压住正文。
- 静态 HTML、sitemap、canonical 和 hreflang 与路由清单一致。
- `npm run lint`、`npm test`、`npm run build`、关键 Playwright 用例通过。

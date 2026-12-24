# 界面：主题、组件和页面区块

界面使用 Tailwind CSS v4 的 Vite 插件、项目内维护的 shadcn/ui（Base UI 风格）组件，以及系统字体。本地安装根锁文件即可构建，浏览器不加载公共 CDN、字体服务或运行时样式生成器。

- **主题**：`src/styles/globals.css` 提供背景、纸面、正文、辅助文字、朱红动作色、装饰标记、分隔线和焦点环。动作色比装饰朱红更深，以便白字按钮可读；暗色模式沿用根元素 `data-theme="dark"`。页面使用 `bg-background`、`bg-card`、`text-foreground`、`text-muted-foreground`、`border-border` 等语义类。
- **基础组件**：`src/components/ui` 不读取业务状态，不自行发请求。按钮用 `Button`；导航链接复用 `buttonVariants`，保留链接和浏览器原生导航行为。输入框要有可访问的标签；仅图标按钮要有本地化的名称。
- **组合区块**：`src/components/blocks` 放导航、纸面文档、版画等组合；页面保留权限、数据、语言和操作逻辑。公开正文和链接在无 JavaScript 时仍可读。登录、支付、授权等判断不放进通用组件。
- **复合控件**：`DialogContent` 要求 `title` 与 `closeLabel`；触发器使用 `DialogTrigger`，或由调用方管理打开状态。`SelectTrigger` 使用关联标签，选项放在 `SelectContent` 中。`TabsList` 标明用途，`TabsTrigger` 与 `TabsContent` 的值配对。跨路由跳转使用有 `aria-current` 的链接，页面内的面板切换才使用 Tabs。
- **分发**：新增文件须在 `cli/files.mjs` 登记；业务专属引用遵循模块裁剪标记。维护包和生成项目都从各自的根锁文件构建。基础类按源码使用情况生成，勿拼接 `bg-${color}` 一类的动态工具类。

页面和弹窗统一使用主题工具类与共用组件。避免复活作用于整站的旧页面选择器，业务专属布局留在对应组件。更改后检查中英文、键盘焦点、窄屏和暗色模式。

## 品牌素材

榫盒的标志由朱红色榫头和两片咬合的侧面组成。默认 [Logo](../public/tenon.svg) 使用透明背景，顶部保留朱红 `#ff572f`，侧面在浅色背景下为墨黑 `#151618`，在深色背景下为纸白 `#f3f4f7`。

- **图标**　替换 `public/tenon.svg` 时保留文件名和有效的 `viewBox`。推荐使用接近正方形的图形，在 16 像素的浏览器标签上仍能辨认。SVG 内可通过 `prefers-color-scheme` 响应深色背景，页面不会对自定义标志执行反色滤镜。
- **分享图**　[public/social.svg](../public/social.svg) 是独立的横版画面，图形内嵌以免预览服务需要额外加载素材。更换 Logo 后也要单独检查这张图。若目标平台只接受位图，请另行导出 PNG 或 JPEG，并更新 [分享元数据](../src/ssr.ts) 中的 `og:image`。
- **名称**　[产品配置](../src/product.json) 提供初始名称，站点后台保存的名称可覆盖默认值。手动改名时同步修改 README 标题和图片中的文字。参见[创建品牌首页](presets.md#创建品牌首页)。

## 操作确认和表单

需要二次确认的动作，在组件顶层取 `const ask = useConfirmation()`，事件处理器中 `if (!await ask(message)) return`。文案说清目标和后果；异步等待前先拷贝表单值。Esc、取消、发起动作的组件卸载均不执行提交。危险动作不得调用浏览器内建确认框。二次确认仅改善交互；服务端权限、幂等检查、MCP 审批仍须执行。

可选项表单优先用 `ChoiceField`；需无脚本提交的少量互斥偏好使用 `PreferenceRadios`。命名控件须能用键盘选择，提交读取表单值。附加提示用 `Tooltip`，不要拿它代替按钮的可访问名称；二态设置用 `Switch`，侧边面板用 `Sheet`，短时反馈用 `Toast`。所有组件只接收数据和回调。

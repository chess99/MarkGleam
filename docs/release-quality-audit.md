# 发布前验证

从干净检出目录执行。需要 Node 22.22+ 或 24.12+、可用的本机回环端口和浏览器。测试数据不使用真实订单、访问令牌、邮件收件人或客户文件。

```sh
npm ci
npm run doctor
npm run lint
npm run typecheck:worker
npm test
npm run test:saas
npm run worker:dry-run
npm run test:worker
npx playwright install chromium firefox webkit
npm run test:e2e
npm audit
```

`worker:dry-run` 会构建编辑器、验证静态页面、编译账户服务、合并资源并检查 Worker 打包。后续两类测试读取同一产物。修改源码后先重新构建。常规 `npm run build` 也会生成测试所需的完整站点。

## 核心场景

| 场景 | 核对要点 |
| --- | --- |
| 首次访问 | 无脚本读取工具说明。语言选择、键盘与暗色样式可用。未知地址返回 HTTP 404 和禁止索引标记 |
| 编辑和导入 | 修改 Markdown、代码、公式和 Mermaid。验证桌面 CodeMirror、手机编辑器、公开 README、批量文件和资源失效提示 |
| 样式与导出 | 免费署名可见，免费用户可临时预览创作者主题与渐变，单张及批量导出恢复原样式。个人署名和无水印导出需要有效权益。验证 PNG、JPEG、WebP 文件头和实际解码、SVG、分片尺寸、ZIP 内容、PDF 页眉与分页 |
| 本地隐私 | JSON 预设不含正文或会员状态。清除登录状态后关闭 PRO 样式，保留本地草稿。确认长邮箱、订单号与对话框在窄屏内可用 |
| 账户 | 用邮箱验证码建号，检查重复使用、退出和多标签页同步。核对角色和账单归属，未结订单阻止注销，注销后会话失效 |
| 交易 | 三语美元报价、Creem 本币实付与全额退款、订单复用、停卖、签名和金额不匹配、迟到与重复回执、退款状态不确定、重启复核、限时会员回退及撤销 |
| 发布 | 先在一次性本地 D1 连续执行两次迁移，核对第二次没有待应用的版本。对测试 Worker 核对首页、工具、登录、账单、后台和 API |

浏览器默认对合并后的本地 workerd 运行，端口为 4327。设置 `MARKGLEAM_E2E_DEV=true` 后执行 `npm run test:e2e -- --project=chromium --workers=1 tests/e2e/saas.spec.ts`，可强制重建开发依赖缓存，验证从首次登录到导出时没有额外页面重载。Firefox 使用测试配置将 WebP 交给下载接口，便于检查文件头。Playwright 的原生打印 PDF 仅由 Chromium 提供。画布和 PDF 测试占用内存较高，可加入 `-- --workers=2`。

[双会话测试](../tests/e2e/operations.spec.ts) 为每种浏览器另起临时 D1，验证后台改价、邀请归因、佣金发放与退回、工单、赠送、兑换、停用和优惠购买。[Worker 测试](../tests/worker.mjs) 使用合成邮件和 Creem 响应检查原始签名、含税换汇、重复回执及停售后重启结算。

## 上线前现场验证

- 用真实移动设备核对系统输入法、剪贴板授权、文件保存和支付应用回跳。浏览器模拟不能复现系统级授权和每种应用内浏览器。
- 在受控环境核对 OAuth 回调地址、邮件送达、域名和商户归属。合成回执无法验证正式渠道是否已开通。对每个启用渠道核对实际金额、订单号、重复返回和全额退款。
- 分别保留数据库快照、配置版本和 Worker 版本，演练恢复。核对对象存储、隐私披露、退款规则与客服入口。详见[部署说明](cloudflare-deployment.md)。
- 远程图片由浏览器直接访问，导出仍受源站 CORS 约束。保留本地导入回退。原生打印与图片型 PDF 的适用范围见[打印指南](printing.md)。

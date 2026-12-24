---
name: tenon-release-check
description: 为 TenonBox 做发布前本地验收，区分 Node 和 workerd 的实际运行、服务商接通、数据库和私有文件恢复。
---

# 发布核验

先分清发行源与生成项目（后者有 `.tenonbox.json`），记录本次代码版本、启用模块和实际部署目标。新终端只放测试配置；不使用生产数据库 URL、商户密钥和通知地址。以下是验收，不执行部署或发送真实通知。

**共同基线。** 根目录依次运行 `npm ci`、`npm run check:arch`、`npm test`、`npm run build`、`npm run build:worker`。构建会做类型检查和首屏预算检查。装好 Playwright Chromium 后运行 `npm run test:e2e -- tests/core.spec.ts`，再加涉及且已安装模块的用例。浏览器用例走 Node 沙盒；单独构建 Worker 没有执行 D1 写入。

**分别验证实际入口。** 生成项目可在本机运行 `npm run worker:dev`，确认使用本地 D1，访问终端报告的本机地址；用新合成账户完成与改动有关的动作，再刷新读取结果。若涉及外部渠道，使用隔离测试配置，不以“已配置”或浏览器回跳作为成功证据。发行源有下列额外门禁（生成项目不分发这些文件），先构建两个目标：

| 改动 | 在发行源运行 | 要看什么 |
| --- | --- | --- |
| 页面、会话、发现入口 | `node tests/start-gate.mjs node .output/server/index.mjs` 和 `node tests/start-gate.mjs d1 .output-worker/server/wrangler.json` | 两个真实运行时的匿名首屏、交互及重启后读取；涉及邀请与来源偏好时各追加 `--acquisition` |
| 对话模型或计费 | `node tests/chat-runtimes.mjs node`、`node tests/chat-runtimes.mjs d1` | 中间正文可读，同一轮重连不再请求模型；终态才扣预占。区分真实宿主中断与准备过的孤儿记录。 |
| 公开认证或账户权限 | 上述两个 Start 门禁各追加 `--identity`；OAuth 变更另跑 `--acquisition` 和 `src/platform/identity/google.test.ts` | 验收一次性邀请并发、改密即撤权、退出、重启登录及无意外联网；本地签名的 OAuth/One Tap 测试不能替代提供方实际配置。见[认证与恢复](../../docs/identity.md)。 |
| 后台通知投递 | `node tests/outbox-runtimes.mjs` | 本地接收端和 workerd 绑定接收已提交事件；核对响应与确认时机。真实渠道是否收到消息另记。 |
| 支付／退款 | `node tests/worker-payments.mjs` | 合成商户回包丢失后，重启并查回结果，不重复退款或冲销。真实商户结算另验。 |
| 存储或模块升级 | `node --import tsx tests/upgrade-history.mjs`，分发变更再跑 `node tests/presets.mjs` | 保留旧库记录、重复初始化不重放；完整发行测试需要其 Git 历史。 |

**备份要能恢复。** `node --import tsx --test src/platform/databases.test.ts` 可在本机演练合成数据库快照校验和空库恢复。业务演练另开同模式、同模块的空目标；先按[存储与迁移](../../docs/databases.md)核对停写、一致性快照和备份密钥，再恢复。含私有文件的应用还要恢复同批对象字节；数据库 `verify` 成功不代表文件或环境密钥已恢复。重新登录核对历史业务记录、权限和待处理投递，不让恢复副本向真实渠道重发。远端 D1 或其他服务端数据库必须在其独立恢复环境另验，不能拿 SQLite 的恢复结果代替。

最后只列四项：实际运行的命令和目标、观察到的业务结果、未测外部环节、影响上线的阻断项。详见[验证手册](../../docs/testing.md)和[部署指南](../../docs/deployment.md)。

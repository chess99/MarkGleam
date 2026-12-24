---
name: tenon-remote-operations
description: 在多个 TenonBox 站点通过 MCP 做有审计的维护；用于连接、预览、审批与故障定位。
---

# tenon-remote-operations

先读 `docs/roles.md`、`docs/contract.md` 和目标站点公开的 `/api/agents/SKILL.md`。把站点 URL、环境（沙盒/生产）和服务账户严格区分，确认目标后再执行任何变更。

## 常用运维与连接命令

```sh
# 1. 只读健康巡检（读取 TENON_SITE_<ALIAS>_URL / TENON_SITE_<ALIAS>_TOKEN）
node cli/tenonbox.mjs site status prod

# 2. 多站点运维 CLI（profiles.json 含 origin 和 tokenEnv 变量名，不含密钥；JSON 参数走 stdin，写操作默认仅预览）
node cli/site-ops.mjs profiles.json prod list
node cli/site-ops.mjs profiles.json prod config claude
node cli/site-ops.mjs profiles.json prod config cursor
node cli/site-ops.mjs profiles.json prod config codex
echo '{}' | node cli/site-ops.mjs profiles.json prod call site.health
echo '{"days":30}' | node cli/site-ops.mjs profiles.json prod call billing.periodReport

# 3. 写入先预览，再使用唯一幂等键正式提交
echo '{"title":"Note","slug":"note","body":"..."}' | node cli/site-ops.mjs profiles.json prod call post.publish
echo '{"title":"Note","slug":"note","body":"..."}' | node cli/site-ops.mjs profiles.json prod call post.publish --commit req-20261221-001

# 4. 本地 stdio MCP 桥接（供桌面客户端直连）
TENONBOX_SITE=https://example.com TENONBOX_TOKEN=tbsa_... node cli/mcp-stdio.mjs
```

也可在目标站点后台「访问令牌 / 服务账户」页面直接复制 Claude Code、Cursor 与 Codex 的现成配置片段。

## 操作铁律

1. **先只读、后预览、再提交**：首次连接先调用只读工具（`site.health`、`billing.periodReport`）确认目标站点名称与 Origin 无误，遵循最小权限原则。
2. **显式幂等键**：MCP 写工具 `inputSchema` 已内置 `idempotencyKey`（必填）与 `preview`（可选）；每个写入意图分配唯一键，仅在完全相同参数重试时复用原键。
3. **尊重人工审批**：返回 `status: "pending"` 的审批请求必须交由真实授权管理员在后台批准；不要尝试绕过确认或升级令牌权限。
4. **未知结果禁止盲重试**：网络超时、退款结果 `unknown` 或服务异常时，先查订单/审计记录或调用核对接口，确认无副作用后再决定后续动作。
5. **跨站批处理隔离**：多站点操作逐站预演并记录站点、操作名、请求 ID 与最终状态；不收集密钥或私密内容，不用一站成功推定另一站状态。

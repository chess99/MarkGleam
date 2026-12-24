# 运营权限组

权限组供管理员将部分业务操作授予普通用户。超级管理员始终是独立的 admin 身份。获得运营权限的账号仍为 user，不会获得全站视图、其他用户完整邮箱、支付凭证、密钥明文、审批权或再授权权限。旧数据库没有权限组时按空列表读取。

## 浏览器管理

仅超级管理员的登录会话可调用以下 POST /api/actions/{操作名}，请求按平台规则附带幂等键。机器令牌、MCP 与普通运营人员均不能管理权限组。

| 操作 | 参数 | 作用 |
| --- | --- | --- |
| role.save | `{name,scopes}` | 创建权限组，返回 id 和 revision |
| role.save | `{id,name,scopes,revision}` | 替换名称与操作范围，保留成员 |
| role.assign | `{id,userId,assigned,revision}` | assigned 为 true 时分配，false 时移除 |
| role.revoke | `{id,revision}` | 撤销权限组及其全部成员授权 |

权限组名称在站内唯一，长度为 1 至 60 个字符。scopes 是不重复的操作名数组，至少一项。范围不得超出当前管理员所拥有的启用范围。为角色新增成员时如果包含已停用或废弃的范围，须先更新权限组；移除成员仍可正常操作。修改时带上当前 revision，并发冲突会返回 409，请重新加载当前版本。只能分配给未被停用的普通用户，正式环境还要求邮箱已验证。不能向自己或其他管理员分配。停用或切换用户身份时清理其权限组成员关系，恢复账号后需要重新授权。

GET /api/state 返回 permissions，列出当前账号可使用的运营操作。超级管理员另可见 admin.roleScopes（name、description）和 admin.roles（id、name、scopes、memberCount、createdAt、updatedAt、revision）。管理员用 admin.accounts 传入 roleId 分页查看普通账户和 member 标记，组内成员排在前面。成员可分配多个组，有效权限为各组操作并集与当前启用模块的交集。新授权和撤销在下一请求生效，已打开的页面需刷新。管理变更进入审计记录。

## 可委托操作

| 范围 | 可见内容或可执行动作 |
| --- | --- |
| admin.users | 查询用户编号、昵称、脱敏邮箱、角色、验证状态与创建时间 |
| admin.timeline | 按指定用户编号查询业务时间线 |
| billing.orders、billing.payments、billing.refunds | 分别查询订单、已支付记录和退款，不包含支付凭证 |
| billing.subscriptions、billing.creditLedger | 分别只读订阅和积分台账，仅限网页会话，不包括任意调整操作 |
| billing.signupCohorts | 读取注册同期群汇总，仅限网页会话 |
| billing.periodReport | 只读比较两个入账期间的汇总金额，不提供订单明细或账务操作 |
| ai.tasks | 查看生成状态与计费点数，不含提示词或结果 |
| ticket.list | 按用户、状态、编号或主题查询工单，含消息正文 |
| ticket.respond、ticket.resolve | 分别回复或关闭指定工单 |
| post.publish、post.remove | 分别发布或编辑文章、移除文章 |

查询沿用 [后台查询约定](commerce.md)。ticket.list 接收 `{query?,userId?,status?,limit?,offset?}`，status 为 open、replied 或 closed，返回 `{items,total}`。ticket.respond 接收 `{id,body}`，ticket.resolve 与 ticket.reopenAny 接收 `{id}`，分别授予关闭、重开他人工单的权限。既有 ticket.reply 和 ticket.close 对普通用户仍限制为本人创建的工单。为客服配置权限时，可按需组合工单列表和回复操作。

## 令牌与审批

每个令牌仅能使用创建时选中的范围，后续新增的运营权限不会自动加入。GET /api/operations、HTTP 操作和 MCP 共用相同授权判断。查询为只读。委托给 Agent 的运营写入仍需超级管理员人工审批，审批时再次核对操作范围、成员授权、账号状态、模块开关和令牌有效期。

撤销成员或收窄权限时，若其他权限组仍提供同一项能力则继续保留。否则该能力从已有令牌中移除，相应待审批请求被驳回，令牌失去全部范围时同步撤销。再次分配同一权限不会恢复旧令牌范围或重开旧申请。管理员常规的全站管理操作不在委托白名单内。

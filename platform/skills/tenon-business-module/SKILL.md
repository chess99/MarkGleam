---
name: tenon-business-module
description: 为 TenonBox 新增可选业务模块或项目自建的 Drizzle 表；用于权限、持久化与发布清单设计。
---

# tenon-business-module

先判断属于**项目私有自定义业务**还是**框架可分发模块**。项目私有表与 SQL 迁移放在项目自有目录，不占用受管表名，也不会被升级覆盖。

## 分层与架构约束（`scripts/check-arch.mjs` 强制校验）

- `src/domain/`：纯业务状态与规则；禁止导入 `src/platform`、`src/providers`、`src/ui`、React、Drizzle 或 `node:*`。
- `src/ui/`、`src/components/`、`src/lib/`、`src/contracts/`：禁止导入服务端驱动、`src/platform`、`src/providers` 或 Drizzle。
- `src/platform/`：HTTP 路由、数据库驱动、鉴权、事务、外部 I/O。Workers 依赖闭包内严禁引入 `node:*` 原生数据库驱动。

## 自建 Drizzle 业务表通道

项目自建表直接通过运行时暴露的 `store.orm` 与 `store.withSchema(extra)` 查询，无需修改 `src/platform/db/select.ts`、`repo.ts` 或 `src/domain/model.ts`：

```ts
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core'
import { pgTable, text as pgText, bigint } from 'drizzle-orm/pg-core'
import { eq } from 'drizzle-orm'

const notesSqlite = sqliteTable('app_notes', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  title: text('title').notNull(),
  createdAt: integer('created_at').notNull(),
})
const notesPg = pgTable('app_notes', {
  id: pgText('id').primaryKey(),
  userId: pgText('user_id').notNull(),
  title: pgText('title').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
})

// 按 store.kind === 'postgres' 选择方言；关系查询用 store.withSchema({ appNotes })
const table = store.kind === 'postgres' ? notesPg : notesSqlite
const rows = await store.orm.select().from(table).where(eq(table.userId, userId))
```

- **事务与并发**：SQLite / PostgreSQL 可用 `store.orm.transaction` 或 `store.unit`；Cloudflare D1 不支持跨往返交互式事务，多语句原子写请用 `store.orm.batch(...)` 或 `store.atomic(...)`。
- **事务内禁止副作用**：不要在事务或可重试回调内发邮件、请求外部 HTTP 或写入文件。
- **备份提醒**：框架加密快照（`npm run db -- backup`）默认跳过 `unmanagedTables`，自建表需单独纳入备份恢复计划。

## 数据库状态与迁移命令

```sh
npm run db -- inspect
npm run db -- status
npm run db -- migrate --dry-run
npm run db -- migrate
```

## 新增可分发模块时的额外步骤

1. 在 `src/contracts/modules.ts` 登记表名、操作、依赖、独占文件与可选 npm 依赖。
2. 在 `cli/files.mjs` 登记新增源码、路由与测试文件，并在共享文件中用 `// @module <name> ... // @end` 或 `// @only <name>` 标注。
3. 验证启用、停用（`disable`）、移除（`remove`）和加装（`add --source`）四态下 `check:arch`、`typecheck`、`test` 均通过。

## 验收检查清单

- 覆盖允许、拒绝、跨账户/跨工作区越权、重复幂等键、并发竞争和失败回滚（不留半写）。
- 区分功能开关与服务端鉴权：隐藏菜单或禁用模块不能替代后端权限校验。
- 新增表分别在 SQLite 与 PostgreSQL（以及 Workers 场景下的 D1）验证建表、读写与恢复。

---
name: tenon-project-kickoff
description: 从 TenonBox 生成并定制独立站点；用于选预设、裁剪模块、换品牌和完成首跑。
---

# tenon-project-kickoff

先读根 `AGENTS.md`、`docs/presets.md` 和 `docs/cli.md`。确认用户旅程、目标数据库和明确不需要的模块，再从发行目录生成独立项目。

## 预设速查

| 预设 | 默认入口 | 适用场景 |
| --- | --- | --- |
| `minimal` | `/docs` | 仅保留身份、权限、基础页面和运营底座，方便自建应用 |
| `saas` | `/pricing` | 收费 SaaS、订阅、兑换码、推广与工单 |
| `studio` | `/` | AI 创作台、流式对话、作品库、计费、博客、展示与代理 |
| `content` | `/blog` | 博客、分类、案例、付费收录与工单 |
| `api` | `/docs` | 接口服务、令牌/服务账户、计费与工单 |
| `launch` | `/welcome` | 品牌落地页、套餐转化与客服 |
| `directory` | `/welcome` | 付费项目目录、审核收录与推广 |

## 常用生成命令

```sh
# 生成默认 Studio 项目（SQLite）
node cli/tenonbox.mjs create ../my-studio --preset studio --database sqlite

# 纯内容站（物理移除计费与展示源码及表定义）
node cli/tenonbox.mjs create ../my-journal --preset content --without billing,showcase --database d1

# 最小站点按需加装 AI（会自动拉入依赖模块 billing）
node cli/tenonbox.mjs create ../my-tool --preset minimal --with ai --database pg

# 体检与升级
cd ../my-studio
npm ci
node cli/tenonbox.mjs doctor
node cli/tenonbox.mjs doctor --production
node cli/tenonbox.mjs upgrade check --dir .
```

## 品牌与配置边界

1. 品牌名、预设、默认首页与模块列表位于 `src/product.json`；访客可见的外观、色板、公告、功能入口和公开第三方 ID 在后台「站点设置」热配，无需改代码重部署。
2. 密钥只通过运行平台环境变量或加密金库配置；禁止写入 `src/product.json`、公开配置或代码仓库。
3. `disable` 仅停用并保留代码与数据表；`remove` 物理移除源码但保留已有表数据；`add --source <发行目录>` 恢复模块。

## 首跑与交付清单

1. 在生成目录依次运行：`npm ci`、`npm run check:arch`、`npm run typecheck`、`npm test`、`npm run build`。Workers 目标另跑 `npm run build:worker`。
2. 实际打开 `/`（英文）与 `/zh/`（中文）各自走一遍注册、核心业务和退出流程，检查深浅色及移动端 375px 布局。
3. 交付记录须列明：预设与启停模块、目标数据库/运行时、可复现启动命令、以及尚未真实联调的外部服务（支付、邮件、OAuth、模型、存储）。未获明确授权不开真实交易或公网发布。

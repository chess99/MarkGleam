# TanStack Start 应用

所有预设共用根目录的 `src/routes/` 和一份 `package-lock.json`。从项目根目录执行：

```sh
npm ci
npm run dev
```

本机英文首页为 http://127.0.0.1:5173/ ，中文首页为 http://127.0.0.1:5173/zh/ 。公共页面服务端渲染，登录后的操作仍由服务端检查会话和权限。对外部署前关闭沙盒，勿将开发服务公开。

## 构建

- **Node/Docker**：`npm run build` 生成 `.output/`，包含服务端入口、运行依赖和公开资源。运行 `npm start`。SQLite 使用持久目录；多实例部署请配置 PostgreSQL。
- **Cloudflare Workers**：`npm run build:worker` 生成独立的 `.output-worker/`。本机可运行 `npm run worker:dev`。在根目录的 `wrangler.jsonc` 管理 D1 和 Cron 配置；运行和预演指向构建生成的 `.output-worker/server/wrangler.json`，勿直接修改产物。
- 两个目标均先生成路由树，再进行类型检查和首屏脚本预算检查。添加或删除模块后重新构建。构建产物、缓存和路由树不随 CLI 分发。

## 从旧入口升级

用新版 CLI 预览变更。旧的 `index.html` 是项目原有的定制文件，升级保留但不再作为应用入口。需要的 HTML、标题、图标或统计配置应迁入相应的 Start 页面、根文档或产品配置中。独立适配器下面的自建文件、SQLite 数据和环境配置不会被 CLI 递归删除；切换 Node 入口前指定原有数据目录的绝对路径或原 PostgreSQL 连接串，防止指向空库。

详见[项目生成和升级](cli.md)、[部署指南](deployment.md)和[验证手册](testing.md)。

界面主题、组件分层与控件约定见[界面开发](ui.md)。

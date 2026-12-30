import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { normalizePath, type Plugin } from 'vite'
import editor from '../package.json' with { type: 'json' }
import tools from '../src/data/toolPages.json' with { type: 'json' }
import policies from '../src/data/policies.json' with { type: 'json' }
import product from '../saas/src/product.json' with { type: 'json' }

// 开发时沿用一个 Vite 服务和同源 Cookie。生产由 Workers Static Assets 优先返回预渲染页面。
export function editorDev(root: string): Plugin {
  const pages = new Set([
    ...tools.flatMap((tool) => [tool.path, tool.enPath, tool.enPath.replace(/^\/en\//, '/ja/')]),
    ...product.externalApp.pricing,
    ...policies.pages.flatMap((p) => [p.path, p.enPath, p.jaPath]),
  ])
  const entry = '/@fs/' + normalizePath(resolve(root, 'src/main.tsx'))
  return {
    name: 'markgleam-editor',
    apply: 'serve',
    config() {
      // 编辑器入口在 Start 根目录之外。冷启动时一次解析它与懒加载面板的依赖。
      const include = [
        ...Object.keys(editor.dependencies).filter(
          (name) => name !== '@jsquash/webp' && name !== 'highlight.js',
        ),
        'highlight.js/lib/common',
        '@jsquash/webp/encode.js',
        'zustand/middleware',
      ]
      return { environments: { client: { optimizeDeps: { include } } } }
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || (req.method !== 'GET' && req.method !== 'HEAD')) return next()
        const { pathname } = new URL(req.url, 'http://localhost')
        const path = pathname.endsWith('/') ? pathname : pathname + '/'
        if (!pages.has(path)) return next()
        try {
          const html = await readFile(resolve(root, 'index.html'), 'utf8')
          const page = await server.transformIndexHtml(
            path,
            html.replace('/src/main.tsx', entry),
            req.url,
          )
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(req.method === 'HEAD' ? undefined : page)
        } catch (error) {
          next(error)
        }
      })
    },
  }
}

// 一个浏览器源，编辑器使用 Vite 热更新，账户路由及 API 交给 TenonBox。
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'vite'
import { createServer as netServer } from 'node:net'
import { once } from 'node:events'
import { existsSync } from 'node:fs'

if (!existsSync('platform/.output/server/index.mjs') || process.argv.includes('--rebuild'))
  execFileSync('npm', ['--prefix', 'platform', 'run', 'build'], { stdio: 'inherit' })
const sample = netServer().listen(0, '127.0.0.1')
await once(sample, 'listening')
const port = sample.address().port
sample.close()
const target = 'http://127.0.0.1:' + port
const child = spawn(process.execPath, ['.output/server/index.mjs'], {
  cwd: 'platform',
  stdio: 'inherit',
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    HOST: '127.0.0.1',
    PORT: String(port),
    TENON_SANDBOX: 'true',
    TENON_DATA_DIR: process.env.MARKGLEAM_TEST_DIR || '.data/dev',
  },
})
process.on('exit', () => child.kill())
child.once('exit', (code) => process.exit(code ?? 0))
const server = await createServer({
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: {
      deny: [
        '.env',
        '.env.*',
        '.dev.vars*',
        '**/.git/**',
        '**/.data/**',
        '**/.wrangler/**',
        '**/*.pem',
        '**/*.db*',
        '**/*.sqlite*',
      ],
    },
    proxy: {
      '^/(?:zh/)?(?:api|admin|billing|login|register|forgot|reset|verify|account|settings|support|rewards|inbox|keys|api-explorer|assets|_serverFn|tenon\\.svg)(?:[/?]|$)':
        { target, changeOrigin: false },
    },
  },
})
await server.listen()
server.printUrls()

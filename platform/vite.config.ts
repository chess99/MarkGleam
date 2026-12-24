import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

// The ten built-in illustrations are deterministic build assets. A visitor's own prompt
// stays in the browser; it is never put in an image URL or request.
function posterAssets(): Plugin {
  let images: Map<string,string> | undefined
  async function assets() {
    if (images) return images
    const files = new Map<string,string>()
    if (JSON.parse(readFileSync(resolve('src/product.json'), 'utf8')).features.includes('ai')) {
      // A generated project without AI may physically omit the artwork module.
      const art = await import(pathToFileURL(resolve('src/domain/art.ts')).href)
      art.posterSamples.forEach((pair:string[], index:number) => pair.forEach((prompt, lang) =>
        files.set(art.posterSamplePath(index,lang), art.image(prompt, art.styles[index] + ':3:4'))))
    }
    return images = files
  }
  return { name: 'tenon-poster-assets',
    async generateBundle() {
      if (this.environment.name !== 'client') return
      for (const [url, source] of await assets()) this.emitFile({type:'asset', fileName:url.slice(1), source})
    },
    async configureServer(server) {
      const files = await assets()
      server.middlewares.use((req, res, next) => {
        const body = files.get((req.url || '').split('?')[0])
        if (!body || !['GET','HEAD'].includes(req.method || '')) return next()
        res.setHeader('Content-Type','image/svg+xml'); res.end(req.method === 'HEAD' ? undefined : body)
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const worker = mode === 'worker'
  return {
    plugins: [tailwindcss(), posterAssets(), tanstackStart(), nitro({
      preset: worker ? 'cloudflare_module' : 'node_server',
      renderer: false,
      compatibilityDate: '2026-01-01',
      cloudflare: {deployConfig:true, nodeCompat:true},
      output: {dir: resolve(worker ? '.output-worker' : '.output')},
      plugins: [resolve(worker ? 'src/platform/worker-cron.ts' : 'src/platform/node-start.ts')],
      routeRules: { '/**': { headers: { 'referrer-policy':'no-referrer','x-frame-options':'DENY','x-content-type-options':'nosniff' } } },
    }), react()],
    ssr: { external: ['cloudflare:workers'] },
    resolve: { alias: {'@':resolve('src'), '#tenon/runtime': resolve('src/platform/runtime.' + (worker ? 'worker' : 'node') + '.server.ts')}, dedupe: ['react','react-dom','@tanstack/react-router'] },
    server: { host:'127.0.0.1', port:5173, strictPort:true, fs:{deny:['.env*','.dev.vars*','*.sqlite','*.sqlite3','*.sqlite-*','*.sqlite3-*','*.db','*.db-*','*.pem','**/.git/**','**/.data/**','**/private-media/**','**/.wrangler/**']} },
  }
})

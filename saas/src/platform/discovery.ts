import { projectPages } from '../contracts/capabilities.ts'
import { surfaceVisible } from '../contracts/site-presentation.ts'
import { enabled, product, visible } from '../product.ts'
import { moduleStores } from './modules.ts'
import { publicPresentation, readPresentation } from './site-presentation.ts'
import type { RelationalDb } from './storage.ts'

// 静态标题、是否允许索引与 SSR 共用同一份可见性规则。
export const publicTitles = new Map<string, [string,string]>([
  ['/docs', ['使用文档', 'Documentation']], ['/changelog', ['更新日志', 'Changelog']],
  ['/privacy', ['隐私政策', 'Privacy']], ['/terms', ['服务条款', 'Terms of service']],
  ['/help', ['帮助中心', 'Help center']], ['/create', ['AI 创作台', 'AI Studio']],
  ['/pricing', ['定价', 'Pricing']], ['/showcase', ['发现', 'Explore']],
  ['/blog', ['博客', 'Blog']], ['/cases', ['使用案例', 'Use cases']],
])

export async function discovery(store: RelationalDb, path: string, origin: string) {
  if (path === '/robots.txt') {
    const privatePages = ['/admin','/settings','/settings/profile','/settings/billing','/settings/api-keys','/settings/affiliates','/studio','/settings/inbox','/verify-email','/reset-password','/settings/tickets','/sign-in','/sign-up','/forgot-password']
    return new Response(['User-agent: *','Disallow: /api/','Disallow: /_serverFn/', ...privatePages.flatMap(p => [p, '/zh'+p]).map(p => 'Disallow: '+p), 'Sitemap: '+origin+'/sitemap.xml',''].join('\n'),{headers:{'content-type':'text/plain; charset=utf-8'}})
  }
  const site = publicPresentation(await readPresentation(store))
  const paths = ['/', ...publicTitles.keys(), ...projectPages.keys()]
  for (const module of moduleStores) {
    if (enabled(module.name) && module.publicPaths) paths.push(...await module.publicPaths(store, site))
  }
  const pages = [...new Set(paths)].filter(route => visible(route) && surfaceVisible(route, site))
  const locales = (path:string) => [origin + path, origin + '/zh' + path]
  if (path === '/llms.txt') {
    let guide = ''
    if (enabled('agents') && product.personalApiKeys) guide = '\n## Agents\n\n- [Agent guide]('+origin+'/api/agents/SKILL.md)\n'
    return new Response('# '+site.brand+'\n\n## Public pages / 公开页面\n\n'+pages.flatMap(p => locales(p).map((url,i) => '- ['+p+' ('+(i ? 'zh-CN':'en')+')]('+url+')')).join('\n')+'\n'+guide,{headers:{'content-type':'text/plain; charset=utf-8'}})
  }
  const xml = (s:string) => s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')
  const entries = pages.flatMap(route => {
    const [en,zh] = locales(route).map(xml)
    const alternates = [['en',en],['zh-CN',zh],['x-default',site.discoveryLocale === 'zh-CN' ? zh : en]].map(([lang,url])=>'<xhtml:link rel="alternate" hreflang="'+lang+'" href="'+url+'"/>').join('')
    return [en,zh].map(url=>'<url><loc>'+url+'</loc>'+alternates+'</url>')
  }).join('')
  return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'+entries+'</urlset>', {headers:{'content-type':'application/xml; charset=utf-8'}})
}

// Adapted for MarkGleam. See saas/NOTICE.
import { HeadContent, Outlet, Scripts, createRootRoute, useMatches } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { MissingPage } from '../ui/Content.tsx'
import { TenonShell } from '../ui/main.tsx'
import type { RouteData } from '../ssr.ts'

export const Route = createRootRoute({
  shellComponent: Document,
  component: Shell,
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1.0' },
      { name: 'theme-color', content: '#ff572f' },
    ],
    links: [{ rel: 'icon', type: 'image/svg+xml', sizes: 'any', href: '/favicon.svg' }],
  }),
})

// 弹窗和通知跨路由保留，会话与业务数据始终使用当前页面的快照。
function Shell() {
  const page = useMatches({ select: matches => matches.at(-1)?.loaderData as RouteData | undefined })
  if (!page) return <Outlet />
  return (
    <TenonShell path={page.info.route} initialChinese={page.info.zh} initialState={page.state} origin={page.info.origin}
      initialPosts={page.posts} initialShowcase={page.showcase}>
      {page.missing ? <MissingPage /> : <Outlet />}
    </TenonShell>
  )
}

function Document({ children }: { children: ReactNode }) {
  const page = useMatches({ select: matches => matches.at(-1)?.loaderData as RouteData | undefined })
  return <html lang={page?.info.zh ? 'zh-CN' : 'en'} data-theme={page?.state.site.defaultTheme ?? 'light'} data-palette={page?.state.site.palette} data-font={page?.state.site.font}
    data-scale={page?.state.site.textScale} data-layout={page?.state.site.navigation} suppressHydrationWarning>
    <head>
      <script dangerouslySetInnerHTML={{ __html: "try{const t=localStorage.getItem('markgleam-appearance')??localStorage.getItem('theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;else if(document.documentElement.dataset.theme==='system')document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}catch{}" }} />
      <HeadContent />
    </head>
    <body><div id="root">{children}</div><Scripts /></body>
  </html>
}

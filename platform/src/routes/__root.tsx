import { HeadContent, Outlet, Scripts, createRootRoute, useMatches } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Content } from '../ui/Content.tsx'
import { TenonShell } from '../ui/main.tsx'
import type { State } from '../ui/common.tsx'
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
    links: [{ rel: 'icon', type: 'image/svg+xml', sizes: 'any', href: '/tenon.svg' }],
  }),
})

// 外壳跨路由保留会话和弹窗，只有匿名首屏数据参与 SSR。
function Shell() {
  const page = useMatches({ select: matches => matches.at(-1)?.loaderData as RouteData | undefined })
  if (!page) return <Outlet />
  return (
    <TenonShell initialChinese={page.info.zh} initialState={page.state as unknown as State} origin={page.info.origin}
      initialPosts={page.posts} initialShowcase={page.showcase} initialArticle={page.info.article}>
      {page.missing ? <Content missing /> : <Outlet />}
    </TenonShell>
  )
}

function Document({ children }: { children: ReactNode }) {
  const page = useMatches({ select: matches => matches.at(-1)?.loaderData as RouteData | undefined })
  return <html lang={page?.info.zh ? 'zh-CN' : 'en'} data-theme={page?.state.site.defaultTheme ?? 'light'} data-palette={page?.state.site.palette} data-font={page?.state.site.font}
    data-scale={page?.state.site.textScale} data-layout={page?.state.site.navigation} suppressHydrationWarning>
    <head>
      <script dangerouslySetInnerHTML={{ __html: "try{const t=localStorage.getItem('theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;else if(document.documentElement.dataset.theme==='system')document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}catch{}" }} />
      <HeadContent />
    </head>
    <body><div id="root">{children}</div><Scripts /></body>
  </html>
}

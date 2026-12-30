import type { ComponentProps } from 'react'
import {
  createLink,
  Link as RouterLink,
  useMatches,
  useNavigate as useRouterNavigate,
  type LinkComponentProps,
} from '@tanstack/react-router'
import { isChinese, localized } from '../locale.ts'

function useChinese() {
  return useMatches({ select: matches => isChinese(matches.at(-1)?.pathname ?? '/') })
}

// 地址栏先于路由内容更新。显式标注当前页的导航沿用页面的选中状态，避免同时高亮两个入口。
const NavigationLink = createLink(({ current, ...props }: ComponentProps<'a'> & { current?: ComponentProps<'a'>['aria-current'] }) =>
  <a {...props} aria-current={current} />
)

// Pages use canonical, unprefixed destinations. Translation links opt into the other locale explicitly.
export function Link({ to, ...props }: LinkComponentProps & { to: string }) {
  const href = localized(to, useChinese())
  if ('aria-current' in props) return <NavigationLink {...props} current={props['aria-current']} to={href} />
  return <RouterLink activeOptions={{ exact: true, includeSearch: false }} {...props} to={href} />
}

export function useNavigate() {
  const navigate = useRouterNavigate()
  const zh = useChinese()
  return ({ to, ...options }: { to: string; search?: Record<string, string | undefined> }) =>
    navigate({ ...options, to: localized(to, zh) })
}

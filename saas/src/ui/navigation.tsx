import {
  Link as RouterLink,
  useLocation,
  useNavigate as useRouterNavigate,
  type LinkComponentProps,
} from '@tanstack/react-router'
import { isChinese, localized } from '../locale.ts'

// Pages use canonical, unprefixed destinations. Translation links opt into the other locale explicitly.
export function Link({ to, ...props }: LinkComponentProps & { to: string }) {
  const zh = useLocation({ select: (location) => isChinese(location.pathname) })
  return <RouterLink activeOptions={{ exact: true, includeSearch: false }} {...props} to={localized(to, zh)} />
}

export function useNavigate() {
  const navigate = useRouterNavigate()
  const zh = useLocation({ select: (location) => isChinese(location.pathname) })
  return ({ to, ...options }: { to: string; search?: Record<string, string | undefined> }) =>
    navigate({ ...options, to: localized(to, zh) })
}

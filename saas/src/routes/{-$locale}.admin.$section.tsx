import { createFileRoute } from '@tanstack/react-router'
import { Admin } from '../ui/Admin.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/admin/$section')({
  // 路径决定分区，搜索和分页只刷新当前列表。
  beforeLoad: context => context.cause === 'stay' ? { accountPage: undefined } : requireAccount(context),
  loader: async context => context.context.accountPage ?? (await requireAccount(context)).accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Admin,
})

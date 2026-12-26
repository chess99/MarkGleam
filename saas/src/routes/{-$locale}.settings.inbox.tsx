import { createFileRoute } from '@tanstack/react-router'
import { Inbox } from '../ui/Account.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/settings/inbox')({
  beforeLoad: requireAccount,
  loader: ({ context }) => context.accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Inbox,
})

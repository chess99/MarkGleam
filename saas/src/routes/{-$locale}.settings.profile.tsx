import { createFileRoute } from '@tanstack/react-router'
import { AccountSettings } from '../ui/Account.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/settings/profile')({
  beforeLoad: requireAccount,
  loader: ({ context }) => context.accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: AccountSettings,
})

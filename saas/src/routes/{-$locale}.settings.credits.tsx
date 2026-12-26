import { createFileRoute } from '@tanstack/react-router'
import { Credits } from '../modules/billing/ui/Billing.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/settings/credits')({
  beforeLoad: requireAccount,
  loader: ({ context }) => context.accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Credits,
})

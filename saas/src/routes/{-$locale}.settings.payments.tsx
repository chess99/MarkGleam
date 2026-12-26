import { createFileRoute } from '@tanstack/react-router'
import { Payments } from '../modules/billing/ui/Billing.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/settings/payments')({
  beforeLoad: requireAccount,
  loader: ({ context }) => context.accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Payments,
})

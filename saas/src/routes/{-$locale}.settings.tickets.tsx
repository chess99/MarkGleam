import { createFileRoute } from '@tanstack/react-router'
import { Support } from '../modules/support/ui/Support.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/settings/tickets')({
  beforeLoad: requireAccount,
  loader: ({ context }) => context.accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Support,
})

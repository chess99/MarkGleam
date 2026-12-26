import { createFileRoute } from '@tanstack/react-router'
import { Redeem } from '../modules/redeem/ui/Redeem.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/settings/redeem')({
  beforeLoad: requireAccount,
  loader: ({ context }) => context.accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Redeem,
})

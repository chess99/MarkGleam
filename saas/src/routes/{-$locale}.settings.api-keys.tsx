import { createFileRoute } from '@tanstack/react-router'
import { Keys } from '../modules/agents/ui/Keys.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/settings/api-keys')({
  beforeLoad: requireAccount,
  loader: ({ context }) => context.accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Keys,
})

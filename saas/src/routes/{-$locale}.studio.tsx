import { createFileRoute } from '@tanstack/react-router'
import { Studio } from '../modules/ai/ui/Creator.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/studio')({
  beforeLoad: requireAccount,
  loader: ({ context }) => context.accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Studio,
})

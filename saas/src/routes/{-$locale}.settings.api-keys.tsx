import { createFileRoute } from '@tanstack/react-router'
import { Keys } from '../modules/agents/ui/Keys.tsx'
import { adminPageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/settings/api-keys')({
  loader: adminPageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Keys,
})

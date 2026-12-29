import { createFileRoute } from '@tanstack/react-router'
import { ApiExplorer } from '../modules/agents/ui/ApiExplorer.tsx'
import { adminPageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/api-explorer')({
  loader: adminPageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: ApiExplorer,
})

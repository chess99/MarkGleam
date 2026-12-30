import { createFileRoute } from '@tanstack/react-router'
import { ApiExplorer } from '../modules/agents/ui/ApiExplorer.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/api-explorer')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: ApiExplorer,
})

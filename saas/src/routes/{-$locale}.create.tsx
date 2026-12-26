import { createFileRoute } from '@tanstack/react-router'
import { Creator } from '../modules/ai/ui/Creator.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/create')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Creator,
})

import { createFileRoute } from '@tanstack/react-router'
import { Pages } from '../ui/main.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/$')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Pages,
})

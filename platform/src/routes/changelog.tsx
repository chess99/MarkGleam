import { createFileRoute } from '@tanstack/react-router'
import { DocsPage } from '../ui/Content.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/changelog')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: DocsPage,
})

import { createFileRoute } from '@tanstack/react-router'
import { Journal } from '../ui/Journal.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/blog/')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Journal,
})

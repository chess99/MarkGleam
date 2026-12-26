import { createFileRoute } from '@tanstack/react-router'
import { Journal } from '../modules/content/ui/Journal.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/blog/')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Journal,
})

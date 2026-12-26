import { createFileRoute } from '@tanstack/react-router'
import { UseCases } from '../modules/content/ui/Journal.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/cases')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: UseCases,
})

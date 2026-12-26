import { createFileRoute } from '@tanstack/react-router'
import { Showcase } from '../modules/showcase/ui/Showcase.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/showcase')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Showcase,
})

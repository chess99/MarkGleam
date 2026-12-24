import { createFileRoute } from '@tanstack/react-router'
import { Showcase } from '../ui/Showcase.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/showcase')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Showcase,
})

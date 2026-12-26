import { createFileRoute } from '@tanstack/react-router'
import { Help } from '../ui/Help.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/help')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Help,
})

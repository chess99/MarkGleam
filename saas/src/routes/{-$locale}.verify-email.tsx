import { createFileRoute } from '@tanstack/react-router'
import { Auth } from '../ui/Auth.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/verify-email')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Auth,
})

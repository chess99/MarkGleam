import { createFileRoute } from '@tanstack/react-router'
import { MissingPage } from '../ui/Content.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/$')({
  loader: async context => ({ ...await pageLoader(context), missing: true }),
  head: ({ loaderData }) => routeHead(loaderData),
  component: MissingPage,
})

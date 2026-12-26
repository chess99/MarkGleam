import { createFileRoute } from '@tanstack/react-router'
import { MarkdownDocument } from '../ui/MarkdownDocument.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/terms')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: MarkdownDocument,
})

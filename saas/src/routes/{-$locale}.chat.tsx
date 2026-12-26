import { createFileRoute } from '@tanstack/react-router'
import { Chat } from '../modules/ai/ui/Chat.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/chat')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Chat,
})

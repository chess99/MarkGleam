import { createFileRoute } from '@tanstack/react-router'
import { dispatch } from '../platform/dispatch.server.ts'

export const Route = createFileRoute('/robots.txt')({
  server: { handlers: { GET: ({ request }) => dispatch(request) } },
})

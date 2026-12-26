import { createFileRoute } from '@tanstack/react-router'
import { dispatch } from '../platform/dispatch.server.ts'

export const Route = createFileRoute('/sitemap.xml')({
  server: { handlers: { GET: ({ request }) => dispatch(request) } },
})

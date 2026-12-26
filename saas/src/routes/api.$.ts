import { createFileRoute } from '@tanstack/react-router'
import { dispatch } from '../platform/dispatch.server.ts'

export const Route = createFileRoute('/api/$')({
  server: {
    handlers: {
      GET: ({ request }) => dispatch(request),
      POST: ({ request }) => dispatch(request),
    },
  },
})

import type { PagesContext } from '../../worker/env'
import { channels } from '../../worker/payments'

export const onRequestGet = ({ env }: PagesContext) =>
  Response.json(
    {
      payments: channels(env),
      authProviders: {
        google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
        github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
        email: Boolean(env.RESEND_API_KEY && env.MAIL_FROM),
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )

import type { PagesContext } from '../../worker/env'
import { getPromotion, prices } from '../../worker/membership'

export const onRequestGet = ({ env }: PagesContext) => {
  const promotion = getPromotion(env)
  return Response.json({
    promotion: {
      enabled: promotion.enabled,
      durationDays: promotion.durationDays,
    },
    prices,
    authProviders: {
      google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
    },
  })
}

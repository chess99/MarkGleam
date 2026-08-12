import { getAuth } from '../../../worker/auth'
import type { PagesContext } from '../../../worker/env'

export const onRequest = ({ request, env }: PagesContext) =>
  getAuth(env, request).handler(request)

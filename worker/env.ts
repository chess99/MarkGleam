export interface Env {
  DB: D1Database
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL?: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  PROMO_ENABLED?: string
  PROMO_DURATION_DAYS?: string
  PROMO_CAMPAIGN_ID?: string
}

export interface ExecutionContextWithWaitUntil {
  waitUntil(promise: Promise<unknown>): void
}

export interface PagesContext {
  request: Request
  env: Env
  params: Record<string, string | string[]>
  waitUntil(promise: Promise<unknown>): void
  next(): Promise<Response>
}

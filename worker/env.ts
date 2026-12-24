export interface Env {
  DB: D1Database
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL?: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  RESEND_API_KEY?: string
  MAIL_FROM?: string
  MAIL_REPLY_TO?: string
  PAYMENT_TEST_MODE?: string
  CREEM_API_KEY?: string
  CREEM_WEBHOOK_SECRET?: string
  CREEM_PRODUCT_ID?: string
  STRIPE_SECRET_KEY?: string
  STRIPE_WEBHOOK_SECRET?: string
  ALIPAY_APP_ID?: string
  ALIPAY_SELLER_ID?: string
  ALIPAY_PRIVATE_KEY?: string
  ALIPAY_PUBLIC_KEY?: string
  WECHAT_APP_ID?: string
  WECHAT_MCH_ID?: string
  WECHAT_PRIVATE_KEY?: string
  WECHAT_CERT_SERIAL?: string
  WECHAT_PUBLIC_KEY_ID?: string
  WECHAT_PUBLIC_KEY?: string
  WECHAT_API_V3_KEY?: string
}

export interface PagesContext {
  request: Request
  env: Env
  params: Record<string, string | string[]>
  waitUntil(promise: Promise<unknown>): void
  next(): Promise<Response>
}

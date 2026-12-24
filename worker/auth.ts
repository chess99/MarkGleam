import policy from '../src/data/policies.json'
import { limitOtp } from './otp'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { emailOTP } from 'better-auth/plugins/email-otp'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { drizzle } from 'drizzle-orm/d1'
import type { Env } from './env'
import * as schema from './schema'

const requiredSecret = (env: Env) => {
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
    throw new Error('BETTER_AUTH_SECRET must contain at least 32 characters')
  }
  return env.BETTER_AUTH_SECRET
}

export const getAuth = (env: Env, request: Request) => {
  const origin = new URL(request.url).origin
  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {}
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    }
  }
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    socialProviders.github = {
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
    }
  }

  return betterAuth({
    appName: 'MarkGleam',
    baseURL: env.BETTER_AUTH_URL || origin,
    basePath: '/api/auth',
    secret: requiredSecret(env),
    trustedOrigins: [env.BETTER_AUTH_URL || origin],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (!env.RESEND_API_KEY || !env.MAIL_FROM) return
        if (ctx.path === '/email-otp/send-verification-otp' || ctx.path === '/sign-in/email-otp') {
          const send = ctx.path.startsWith('/email-otp/')
          if (send && ctx.body?.type !== 'sign-in') throw new APIError('BAD_REQUEST')
          if (typeof ctx.body?.email !== 'string' || ctx.body.email.length > 254)
            throw new APIError('BAD_REQUEST')
          await limitOtp(
            env,
            send ? 'send' : 'verify',
            ctx.body.email,
            ctx.headers?.get('cf-connecting-ip') || 'local',
          )
        }
      }),
    },
    plugins:
      env.RESEND_API_KEY && env.MAIL_FROM
        ? [
            emailOTP({
              storeOTP: 'hashed',
              expiresIn: 300,
              allowedAttempts: 3,
              async sendVerificationOTP({ email, otp, type }) {
                if (type !== 'sign-in') throw new Error('Unsupported OTP purpose')
                const replyTo = env.MAIL_REPLY_TO?.trim() || policy.email
                const response = await fetch('https://api.resend.com/emails', {
                  method: 'POST',
                  headers: {
                    Authorization: 'Bearer ' + env.RESEND_API_KEY,
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({
                    from: env.MAIL_FROM,
                    ...(replyTo ? { reply_to: replyTo } : {}),
                    to: [email],
                    subject: 'MarkGleam · Sign-in code / 登录验证码 / ログインコード',
                    text:
                      'MarkGleam · ' +
                      otp +
                      '\n\nValid for 5 minutes. Do not share this code.\n验证码 5 分钟内有效，请勿转发。\n有効期限は5分です。コードを他人に教えないでください。',
                  }),
                  signal: AbortSignal.timeout(10000),
                })
                if (!response.ok) {
                  console.error(
                    JSON.stringify({ event: 'otp_mail_failed', status: response.status }),
                  )
                  throw new Error('Email delivery failed')
                }
              },
            }),
          ]
        : [],
    database: drizzleAdapter(drizzle(env.DB), {
      provider: 'sqlite',
      schema,
    }),
    socialProviders,
    emailAndPassword: { enabled: false },
    user: {
      deleteUser: {
        enabled: true,
        async beforeDelete(user, req) {
          if (
            req?.headers.get('x-confirm-account') !== encodeURIComponent(user.email.toLowerCase())
          ) {
            throw new APIError('BAD_REQUEST', { message: 'Account confirmation required' })
          }
          const pending = await env.DB.prepare(
            "SELECT id FROM purchase_order WHERE user_id=? AND (status='confirming' OR (status='pending' AND (expires_at>? OR expires_at IS NULL OR (provider='creem' AND checkout_id IS NOT NULL)))) LIMIT 1",
          )
            .bind(user.id, Date.now())
            .first()
          if (pending)
            throw new APIError('CONFLICT', {
              message: 'Resolve the pending order before deleting this account',
            })
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            try {
              await env.DB.prepare(
                `INSERT INTO product_event
                  (id, user_id, event_name, source, created_at)
                 VALUES (?1, ?2, 'account_created', 'auth', ?3)`,
              )
                .bind(crypto.randomUUID(), user.id, Date.now())
                .run()
            } catch {
              // Account creation must not fail if optional product analytics fails.
            }
          },
        },
      },
    },
    advanced: {
      database: { generateId: () => crypto.randomUUID() },
    },
  })
}

export const getServerSession = async (env: Env, request: Request) => {
  const auth = getAuth(env, request)
  return auth.api.getSession({ headers: request.headers })
}

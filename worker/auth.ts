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
    trustedOrigins: [origin, 'https://markgleam.com', 'http://localhost:5173'],
    database: drizzleAdapter(drizzle(env.DB), {
      provider: 'sqlite',
      schema,
    }),
    socialProviders,
    emailAndPassword: { enabled: false },
    user: {
      deleteUser: { enabled: true },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            try {
              await env.DB.prepare(
                `INSERT INTO product_event
                  (id, user_id, event_name, source, created_at)
                 VALUES (?1, ?2, 'account_created', 'oauth', ?3)`,
              ).bind(crypto.randomUUID(), user.id, Date.now()).run()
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

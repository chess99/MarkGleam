import { siteCookieName } from '../../contracts/site-origin.ts'
import { betterAuth } from 'better-auth/minimal'
import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { emailOTP } from 'better-auth/plugins/email-otp'
import { product } from '../../product.ts'
import { oneTap } from 'better-auth/plugins/one-tap'
import { workersPassword } from '../password-codec.ts'
import * as sqlite from './sqlite.ts'
import * as pg from './pg.ts'

const ephemeralProviderFields = { accessToken:null,refreshToken:null,idToken:null,scope:null,accessTokenExpiresAt:null,refreshTokenExpiresAt:null }

type AdapterDb = Parameters<typeof drizzleAdapter>[0]
export type IdentityConfig = {
  database: AdapterDb
  dialect: 'sqlite' | 'pg'
  origin: string
  secret: string
  google?: { clientId: string; clientSecret: string; oneTap?: boolean }
  github?: { clientId: string; clientSecret: string }
  sendLoginCode?(email: string, otp: string): Promise<void>
  beforeUser(email: string, emailVerified: boolean): Promise<void>
  userIdGenerated?(id:string):void
  beforeSession(userId: string): Promise<void>
  afterSession?(userId: string,sessionId: string): Promise<void>
  verified?(userId: string): Promise<void>
}

export function identityService(config: IdentityConfig) {
  const origin = new URL(config.origin)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  if (!(origin.protocol === 'https:' || (loopback && origin.protocol === 'http:')) ||
      origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash)
    throw new Error('认证服务需要有效的站点来源')
  if (config.secret.length < 32) throw new Error('认证服务密钥未配置')
  return betterAuth({
    appName: product.brand,
    baseURL: origin.origin, basePath: '/api/identity', secret: config.secret, trustedOrigins: [origin.origin],
    database: drizzleAdapter(config.database, {
      provider: config.dialect, schema: config.dialect === 'pg' ? pg : sqlite,
      // D1 commits its own batches; it cannot use interactive transactions.
      transaction: false,
    }),
    emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128,
      password: workersPassword, revokeSessionsOnPasswordReset: true },
    emailVerification: { sendOnSignUp: false, sendOnSignIn: false,
      afterEmailVerification: async user => { await config.verified?.(user.id) } },
    socialProviders: {
      ...(config.google && { google: { clientId: config.google.clientId, clientSecret: config.google.clientSecret } }),
      ...(config.github && { github: { clientId: config.github.clientId, clientSecret: config.github.clientSecret } }),
    },
    plugins: [
      ...(config.google?.oneTap ? [oneTap({ clientId: config.google.clientId })] : []),
      ...(config.sendLoginCode ? [emailOTP({
        storeOTP: 'hashed', expiresIn: 300, allowedAttempts: 3,
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== 'sign-in') throw new Error('Unsupported login purpose')
          await config.sendLoginCode!(email, otp)
        },
      })] : []),
    ],
    session: { expiresIn: 14 * 86400, cookieCache: { enabled: false } },
    account: { accountLinking: { enabled: true, trustedProviders:[], requireLocalEmailVerified: true, allowDifferentEmails: false }, encryptOAuthTokens: true },
    advanced: {
      cookiePrefix: siteCookieName(origin, 'better-auth'),
      ipAddress: { disableIpTracking: true },
      database: { generateId: ({model}) => {
        const id=crypto.randomUUID()
        if (model==='user') config.userIdGenerated?.(id)
        return id
      } },
      defaultCookieAttributes: { sameSite: 'lax', httpOnly: true, secure: origin.protocol === 'https:' },
    },
    // The application runs its atomic database throttles before the public handler.
    rateLimit: { enabled: false },
    telemetry: { enabled: false }, logger: { disabled: true },
    databaseHooks: {
      // Authentication is the only requested OAuth scope of work. Drop tokens before durable storage.
      account: {
        create: { before: async a => ({data:{...a,...ephemeralProviderFields}}) },
        update: { before: async a => ({data:{...a,...ephemeralProviderFields}}) },
      },
      user: { create: { before: async user => { await config.beforeUser(user.email,user.emailVerified === true) } } },
      session: { create: { before: async data => {
        await config.beforeSession(data.userId)
        return { data: { ...data, ipAddress: null, userAgent: null } }
      }, after:async data=>{await config.afterSession?.(data.userId,data.id)} } },
    },
  })
}

import { siteCookieName } from '../../contracts/site-origin.ts'
import { betterAuth } from 'better-auth/minimal'
import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { makeSignature } from 'better-auth/crypto'
import { emailOTP } from 'better-auth/plugins/email-otp'
import { product } from '../../product.ts'
import { oneTap } from 'better-auth/plugins/one-tap'
import { workersPassword } from '../password-codec.ts'
import * as sqlite from './sqlite.ts'
import * as pg from './pg.ts'

export const codeSeconds = 300
export type EmailChallenge = { email: string; userId?: string; prepared?: string; blocked?: Error }
const ephemeralProviderFields = { accessToken:null,refreshToken:null,idToken:null,scope:null,accessTokenExpiresAt:null,refreshTokenExpiresAt:null }

type AdapterDb = Parameters<typeof drizzleAdapter>[0]
export type IdentityConfig = {
  database: AdapterDb
  transaction?: boolean
  dialect: 'sqlite' | 'pg'
  origin: string
  secret: string
  google?: { clientId: string; clientSecret: string; oneTap?: boolean }
  github?: { clientId: string; clientSecret: string }
  emailOtp?: EmailChallenge
  beforeUser(email: string, emailVerified: boolean): Promise<void>
  userIdGenerated?(id:string):void
  beforeSession(userId: string): Promise<void>
  afterSession?(userId: string,sessionId: string): Promise<void>
  verified?(userId: string): Promise<void>
}

export function identityService(config: IdentityConfig) {
  const origin = new URL(config.origin)
  const challenge = config.emailOtp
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
      transaction: config.transaction ?? false,
    }),
    emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128,
      password: workersPassword, revokeSessionsOnPasswordReset: true },
    emailVerification: { sendOnSignUp: false, sendOnSignIn: false,
      afterEmailVerification: async user => { await config.verified?.(user.id) } },
    socialProviders: {
      ...(config.google && { google: { clientId: config.google.clientId, clientSecret: config.google.clientSecret } }),
      ...(config.github && { github: { clientId: config.github.clientId, clientSecret: config.github.clientSecret } }),
    },
    ...(challenge && { verification: { storeIdentifier:'hashed' as const } }),
    plugins: [
      ...(config.google?.oneTap ? [oneTap({ clientId: config.google.clientId })] : []),
      ...(challenge ? [emailOTP({
        otpLength:6, expiresIn:codeSeconds, allowedAttempts:3,
        // 摘要绑定站点、邮箱及签发时的账户。删号或换绑后，原验证码不能用于新身份。
        storeOTP: {hash: otp => makeSignature(JSON.stringify(['email-otp',origin.origin,challenge.email,challenge.userId,otp]),config.secret)},
        generateOTP:() => challenge.prepared,
        // 只允许桥接层的服务器端签发，所有交付通过本站的账户邮件通道。
        async sendVerificationOTP() { throw new Error('Use the account email service') },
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

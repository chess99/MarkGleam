import { generateRandomString, makeSignature } from 'better-auth/crypto'
import { sql } from 'drizzle-orm'
import { product } from '../../product.ts'
import { accountMail, sendMail } from '../account-mail.ts'
import { readOnly } from '../db/repo.ts'
import { check, sandbox, sha, throttle, type Settings } from '../model.ts'
import { requestLanguage } from '../request-locale.ts'
import { readPresentation } from '../site-presentation.ts'
import { HttpError, type RelationalDb } from '../storage.ts'
import { invitation, InviteDenied, requireInvite } from './control.ts'
import { codeSeconds, type EmailChallenge } from './config.ts'

const cooldown = 55
const resendAfter = 60

export function otpLimitId(env: Settings, scope: string, value: string) {
  const payload = JSON.stringify(['otp-limit', scope, value])
  return env.BETTER_AUTH_SECRET ? makeSignature(payload, env.BETTER_AUTH_SECRET).then(sha) : sha(payload)
}

export function allowEmailOtp(env: Settings) {
  return env.EMAIL_OTP_ENABLED === undefined ? (product.emailOtp ?? sandbox(env)) : env.EMAIL_OTP_ENABLED === 'true'
}

export function enabledEmailOtp(env: Settings) {
  return (
    allowEmailOtp(env) &&
    accountMail(env).mode !== 'unavailable' &&
    (sandbox(env) || (env.BETTER_AUTH_SECRET?.length ?? 0) >= 32)
  )
}

export class OtpRetry extends HttpError {
  readonly retryAfter: number
  constructor(retryAfter: number) {
    super(429, '验证码请求过于频繁，请稍后再试')
    this.retryAfter = retryAfter
  }
}

// 每个地址使用一个连续冷却期，避免固定窗口交界处重复发信。
// CAS 由同一条 SQL 执行，多个 Worker 竞争时只有一个会拿到发送许可。
async function claimDelivery(store: RelationalDb, env: Settings, email: string) {
  const id = await otpLimitId(env, 'email', email),
    now = Date.now(),
    until = now + cooldown * 1000
  try {
    await store.atomic([
      {
        query: sql`INSERT INTO tenon_limits(id,hits,until_ms) VALUES(${id},1,${until})
        ON CONFLICT(id) DO UPDATE SET hits=1, until_ms=excluded.until_ms WHERE tenon_limits.until_ms<=${now}`,
        expected: 1,
      },
    ])
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 409) throw error
    const [entry] = await readOnly(store, (r) => r.rows(sql`SELECT until_ms FROM tenon_limits WHERE id=${id}`), {
      workspaces: [],
    })
    throw new OtpRetry(Math.max(1, Math.ceil((Number(entry?.until_ms ?? until) - Date.now()) / 1000)))
  }
  try {
    await throttle(store, 'otp-hour:' + id, 8, 3600_000)
  } catch (error) {
    if (error instanceof HttpError && error.status === 429)
      throw new OtpRetry(3600 - (Math.floor(Date.now() / 1000) % 3600))
    throw error
  }
  return { id, until }
}

function mailContent(req: Request, site: { brand: string; brandZh: string }, code: string) {
  const zh = requestLanguage(req) === 'zh'
  const ja = /^ja(?:-|,|;|$)/i.test(req.headers.get('x-tenon-language') ?? req.headers.get('accept-language') ?? '')
  const brand = (zh && !ja ? site.brandZh || site.brand : site.brand).replace(/[\x00-\x1f\x7f]/g, ' ')
  const [heading, expiry, footer] = ja
    ? [
        'ログインコード',
        'このコードは 5 分間有効です。',
        'このコードを他の人に教えないでください。心当たりがない場合は、このメールを無視してください。',
      ]
    : zh
      ? ['登录验证码', '请在 5 分钟内输入此验证码。', '请勿将验证码转发给他人。若非本人操作，请忽略此邮件。']
      : [
          'Your sign-in code',
          'Enter this code within 5 minutes.',
          'Do not share this code. If you did not request it, you can ignore this email.',
        ]
  const escaped = brand.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const subject = brand + ' · ' + heading
  return {
    subject,
    text: subject + '\n\n' + code + '\n\n' + expiry + '\n' + footer,
    html:
      '<!doctype html><html lang="' +
      (ja ? 'ja' : zh ? 'zh-CN' : 'en') +
      '"><body style="background:#faf8f3;color:#231f1b;font:16px/1.6 system-ui,sans-serif">' +
      '<main style="max-width:520px;margin:32px auto;padding:24px;background:white;border-top:4px solid #b43722"><p>' +
      escaped +
      '</p><h1>' +
      heading +
      '</h1>' +
      '<p style="font:700 32px/1.6 monospace;letter-spacing:5px">' +
      code +
      '</p><p>' +
      expiry +
      '</p><small>' +
      footer +
      '</small></main></body></html>',
  }
}

// 先让邮件商接收，再通过 Better Auth 的服务器专用 createVerificationOTP 轮换。
// 邮件服务异常时原验证码继续有效；失败补发仍受 IP 和邮箱每小时上限保护。
async function prepareLoginCode(store: RelationalDb, env: Settings, req: Request, email: string) {
  const mail = accountMail(env)
  check(mail.mode !== 'unavailable', '账户邮件不可用', 503)
  const { id, until } = await claimDelivery(store, env, email)
  const code = generateRandomString(6, '0-9')
  if (mail.mode === 'configured') {
    let status: number | undefined
    const accepted = await sendMail(
      mail,
      email,
      mailContent(req, await readPresentation(store), code),
      crypto.randomUUID(),
      (value) => {
        status = value
      },
    ).catch(() => false)
    if (!accepted) {
      console.error(JSON.stringify({ event: 'otp_mail_failed', provider: mail.provider, status }))
      await store
        .atomic([{ query: sql`DELETE FROM tenon_limits WHERE id=${id} AND until_ms=${until}`, expected: 1 }])
        .catch(() => {})
      throw new HttpError(503, '未能发送验证码，请稍后重试')
    }
    check(Date.now() < until, '未能发送验证码，请稍后重试', 503)
  }
  return code
}

export function issuedLoginCode(env: Settings, code: string) {
  return Response.json(
    { ok: true, ...(sandbox(env) && { previewCode: code, expiresIn: codeSeconds, retryAfter: resendAfter }) },
    {
      headers: { 'X-OTP-Expires-In': String(codeSeconds), 'X-OTP-Resend-After': String(resendAfter) },
    },
  )
}

// 此处只预检，邀请码是否尚可消费由创建工作区的事务再次裁决。
// 拒绝原因仅在验证邮箱之后披露，防止未经授权查询账户是否存在。
export async function emailChallenge(
  store: RelationalDb,
  env: Settings,
  req: Request,
  email: string,
  send: boolean,
  supplied?: unknown,
) {
  check(allowEmailOtp(env), '此登录方式未启用', 404)
  check(enabledEmailOtp(env), '账户邮件不可用', 503)
  check(
    /^(?:[a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/.test(email),
    '请填写有效邮箱',
  )
  const challenge = await readOnly<EmailChallenge>(
    store,
    async (repo) => {
      const [user] = await repo.rows(sql`SELECT id,disabled_at FROM users WHERE email=${email}`)
      if (user)
        return {
          email,
          userId: String(user.id),
          blocked: user.disabled_at ? new HttpError(403, '账户已停用') : undefined,
        }
      if (!send) {
        try {
          await requireInvite(repo, env, invitation(req, supplied), email)
        } catch (error) {
          if (error instanceof InviteDenied) return { email, blocked: error }
          throw error
        }
      }
      return { email }
    },
    { workspaces: [] },
  )
  if (send) challenge.prepared = await prepareLoginCode(store, env, req, email)
  return challenge
}

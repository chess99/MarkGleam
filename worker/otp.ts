import { APIError } from 'better-auth/api'
import type { Env } from './env'

// 不同 Worker 实例共用计数器，限额内才增加写入。表中不保存邮箱、IP 或验证码原文。
export async function limitOtp(env: Env, action: 'send' | 'verify', email: string, ip: string) {
  const now = Date.now()
  const consume = async (scope: string, max: number, windowMs = 60000) => {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify([env.BETTER_AUTH_SECRET, action, scope])),
    )
    const key = btoa(String.fromCharCode(...new Uint8Array(digest)))
    const result = await env.DB.prepare(
      `INSERT INTO otp_limit(scope,attempts,expires_at) VALUES(?,1,?)
    ON CONFLICT(scope) DO UPDATE SET
      attempts=CASE WHEN expires_at<=? THEN 1 ELSE attempts+1 END,
      expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END
    WHERE attempts<? OR expires_at<=?`,
    )
      .bind(key, now + windowMs, now, now, max, now)
      .run()
    if (!result.meta.changes)
      throw new APIError('TOO_MANY_REQUESTS', { message: 'Please try again in one minute.' })
  }
  await consume('ip:' + ip, action === 'send' ? 6 : 15)
  // 留出 5 秒余量，避免前端 60s 倒计时归零瞬间重发时因网络/计时抖动误触 429。
  await consume('mail:' + email.trim().toLowerCase(), action === 'send' ? 1 : 5, action === 'send' ? 55000 : 60000)
  await env.DB.prepare(
    'DELETE FROM otp_limit WHERE scope IN (SELECT scope FROM otp_limit WHERE expires_at<=? LIMIT 64)',
  )
    .bind(now)
    .run()
}

import type { RefundReply } from '../domain/model.ts'

export type CreemRefundSubmission = { state: 'failed' | 'pending' | 'review' | 'unknown'; reply: RefundReply }
export type CreemRefundTransaction = { id: string; paid: number; currency: string }

// Creem 的 message 通常是数组。只提取已知原因，不透传或保存商户原文。
function insufficientBalance(body: Record<string, unknown>) {
  const messages = Array.isArray(body.message) ? body.message : [body.message]
  return [body.code, body.error, ...messages].some(value => {
    if (typeof value !== 'string') return false
    const text = value.slice(0, 1024).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/n['’]t\b/gi, ' not')
    return /\b(insufficient|not (?:have )?(?:enough|sufficient)|exceeds?)\b.{0,48}\b(balance|funds)\b/i.test(text) ||
      /\bbalance\b.{0,32}\b(insufficient|too low|not (?:enough|sufficient))\b/i.test(text)
  })
}

// 提交回执可解释失败或等待原因。全退仍须由原交易或签名通知确认。
export async function creemRefundReply(response: Response, tx: CreemRefundTransaction): Promise<CreemRefundSubmission | undefined> {
  const httpStatus = response.status
  const data: unknown = await response.json().catch(() => null)
  const body = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : undefined
  const trace = body?.trace_id
  const traceId = typeof trace === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(trace) ? trace : undefined
  const result = (state: CreemRefundSubmission['state'], reason?: RefundReply['reason']): CreemRefundSubmission =>
    ({ state, reply: { httpStatus, ...(reason && { reason }), ...(traceId && { traceId }) } })

  if (!response.ok) {
    if (!body || (body.status != null && body.status !== httpStatus) ||
      (body.transaction_id != null && body.transaction_id !== tx.id)) return result('unknown')
    if ([400, 402, 403, 422].includes(httpStatus) && insufficientBalance(body)) return result('failed', 'insufficient_balance')
    if (httpStatus === 401 || httpStatus === 403) return result('failed', 'access_denied')
    if (httpStatus === 404) return result('failed', 'not_found')
    if ([400, 402, 422].includes(httpStatus) && (body.error || body.message || body.code)) return result('failed', 'rejected')
    return result('unknown')
  }
  if (!body || body.transaction_id !== tx.id || body.amount !== tx.paid || body.currency !== tx.currency) return
  switch (body.status) {
    case 'pending': return result('pending')
    case 'requiresAction': return result('review', 'requires_action')
    case 'succeeded': return result('pending', 'confirming')
    case 'failed': return result('failed', insufficientBalance(body) ? 'insufficient_balance' : undefined)
    case 'canceled': return result('failed', 'canceled')
  }
}

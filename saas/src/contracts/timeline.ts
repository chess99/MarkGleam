// Stable event keys, never derived from prose. Resource IDs are local, owner-visible references.
export const timelineKinds = [
  'account.disabled',
  'account.enabled',
  'account.roleChanged',
  'account.signup',
  'article.published',
  'article.removed',
  'commission.accrued',
  'commission.reversed',
  'conversation.deleted',
  'credits.granted',
  'credits.deducted',
  'credits.redeemed',
  'redemption.enabled',
  'redemption.disabled',
  'redemption.revoked',
  'membership.granted',
  'membership.redeemed',
  'order.created',
  'order.paid',
  'order.refunded',
  'partner.approved',
  'partner.rejected',
  'plan.updated',
  'settings.billing',
  'settings.showcase',
  'settings.commission',
  'submission.created',
  'submission.queued',
  'submission.refunded',
  'submission.resubmitted',
  'submission.approved',
  'submission.changesRequested',
  'submission.unpublished',
  'subscription.renewalStopped',
  'subscription.renewalResumed',
  'task.failed',
  'task.deleted',
  'task.submitted',
  'task.succeeded',
  'ticket.closed',
  'ticket.opened',
  'ticket.replied',
  'ticket.reopened',
  'trial.accepted',
  'trial.invited',
  'trial.revoked',
  'withdrawal.canceled',
  'withdrawal.requested',
  'withdrawal.paid',
  'withdrawal.rejected',
] as const
export type TimelineContext = { kind: (typeof timelineKinds)[number]; resourceId?: string }
export function validTimelineContext(value: unknown): value is TimelineContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return (
    Object.keys(v).every((k) => k === 'kind' || k === 'resourceId') &&
    timelineKinds.some((k) => k === v.kind) &&
    (v.resourceId === undefined ||
      (typeof v.resourceId === 'string' && v.resourceId.length > 0 && v.resourceId.length <= 128))
  )
}

import { failure, message } from '../../../contracts/messages.ts'
import { settleCredits } from '../../billing/domain/credits.ts'
import { check, log, mine, type DomainState } from '../../../domain/model.ts'
import type { Task } from './model.ts'
import type { TenonModule } from '../../../domain/module.ts'

// 已派发但缺少可查询编号时，缩短等待时间且不再派发。
export const dispatchTimeout = 300_000
export const taskTimeout = 3_600_000

export function taskTimedOut(task: Task, now: number) {
  const limit = task.dispatchedAt !== undefined && !task.predictionId ? dispatchTimeout : taskTimeout
  return now - (task.dispatchedAt ?? task.createdAt) > limit
}

export function taskResult({ id, status, error }: Task) {
  return { taskId: id, status, pending: status === 'pending', ...(status === 'failed' && error && { error }) }
}

type Reason = 'timeout' | 'refund'
export function settle(s:DomainState, task:Task, now:number, success:boolean, error?:string, reason?:Reason) {
  check(task.status === 'pending', failure('error.task.ended'), 409)
  if (success) task.progress = 'delivered'
  else if (task.progress === 'storing') task.progress = 'storage_unconfirmed'
  else if (reason === 'timeout') task.progress = task.progress === 'dispatching' ? 'dispatch_unconfirmed' : 'timed_out'
  else if (reason === 'refund') task.progress = 'cancelled'
  delete task.nextPollAt
  delete task.pollingAt
  task.finishedAt = now
  task.status = success ? 'succeeded' : 'failed'
  if (!success) task.error = error ?? message('error.task.failed')
  const loss = settleCredits(s, task, now, success)
  if (success) log(s, task.userId, now, { kind:'task.succeeded', resourceId:task.id }, undefined, 'title.ready')
  else log(s, task.userId, now, { kind:'task.failed', resourceId:task.id }, loss, 'title.failed')
}

export function timeout(s:DomainState, task:Task, now:number) {
  settle(s, task, now, false, message('error.task.timeout'), 'timeout')
}

export const creditHolds: NonNullable<TenonModule['creditHolds']> = {
  reserved(s, userId) {
    return mine(s.tasks, userId).reduce((sum, task) => sum + (task.status === 'pending' ? task.cost : 0), 0)
  },
  cancel(s, userId, batchId, now) {
    for (const task of mine(s.tasks, userId)) {
      if (task.status === 'pending' && task.holds.some(hold => hold.batchId === batchId))
        settle(s, task, now, false, message('error.task.refunded'), 'refund')
    }
  },
}

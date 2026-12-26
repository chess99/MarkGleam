import { failure } from '../contracts/messages.ts'
import { check, log, mine } from './model.ts'
import { enabled } from '../product.ts'
import { operation, str } from './operation.ts'
import { domainModules } from './modules.ts'

export const community = [
  operation("system", "system.signup", "初始化用户权益", {}, { ref: str() }, (s, { user, now }, a) => {
    check(user, failure('error.signup.missingUser'), 401)
    let welcomed = false
    for (const feature of domainModules) {
      if (enabled(feature.name) && feature.signup?.(s, user, now, a.ref)) welcomed = true
    }
    if (!welcomed) log(s, user.id, now, { kind: 'account.signup' })
  }),
  operation("user", "notification.read", "全部通知标为已读", {}, {}, (s, { user }) => {
    for (const note of mine(s.outbox, user.id)) note.read = true
  }),
]

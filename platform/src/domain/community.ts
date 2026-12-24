// @module billing
import { settings } from "./catalog.ts"
import { deduct, grant } from "./credits.ts"
// @end
import { check, day, log, mine, owned, requireItem } from "./model.ts"
import { enabled } from "../product.ts"
import { int, operation, str } from "./operation.ts"

// @module billing
const id = str()
const amount = int()
// @end
const code = () => crypto.randomUUID().replaceAll("-", "").toUpperCase() // @only affiliate

export const community = [
  operation("system", "system.signup", "初始化用户权益", {}, { ref: str() }, (s, { user, now }, a) => {
    check(user, "缺少新用户", 401)
    // @module affiliate
    if (enabled("affiliate")) {
      check(!s.referrals.some(r => r.userId === user.id), "已发放注册权益", 409)
      const parent = s.referrals.find(r => r.code === a.ref?.toUpperCase())
      const channel = s.channels?.find(v => v.id === a.ref?.toUpperCase() && v.status === "active")
      const invitedBy = channel?.userId ?? parent?.userId
      check(!invitedBy || invitedBy !== user.id, "不可邀请自己", 409)
      s.referrals.unshift({ ...owned(user.id, now), code: code().slice(0, 16), invitedBy })
      if (channel) (s.sources ??= []).push({ ...owned(user.id, now), channelId: channel.id })
    }
    // @end
    // @module billing
    const { signupCredits, signupDays } = settings(s)
    if (enabled("billing") && signupCredits) {
      grant(s, user.id, now, signupCredits, "注册赠送", now + signupDays * day)
      return log(s, user.id, now, { kind: 'account.signup' }, `已收到 ${signupCredits} 点新用户积分，有效期 ${signupDays} 天`, "欢迎加入")
    }
    // @end
    log(s, user.id, now, { kind: 'account.signup' }, "已完成注册")
  }),
  // @module billing
  operation("admin", "credits.grant", "为指定用户发放积分", { userId: id, amount },
    { reason: str(200), days: int(3650) }, (s, { now, users }, a) => {
      const user = requireItem(users.find(u => u.id === a.userId))
      grant(s, user.id, now, a.amount, a.reason ?? "管理员发放", a.days ? now + a.days * day : undefined)
      log(s, user.id, now, { kind: 'credits.granted' }, `管理员发放了 ${a.amount} 点积分`, "积分到账")
    }),
  operation("admin", "credits.deduct", "扣除指定用户的可用积分，不影响预占", { userId:id, amount, reason:str(200) }, {},
    (s, { now,users }, a) => {
      const user=requireItem(users.find(u=>u.id===a.userId))
      const id=deduct(s,user.id,now,a.amount,a.reason)
      log(s,user.id,now,{ kind:'credits.deducted',resourceId:id }, "管理员已扣除可用积分", "积分调整")
      return { id, amount:a.amount }
    }),
  // @end
  operation("user", "notification.read", "全部通知标为已读", {}, {}, (s, { user }) => {
    for (const note of mine(s.outbox, user.id)) note.read = true
  }),
]

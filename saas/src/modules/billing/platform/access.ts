import type { HttpContext } from '../../../platform/module.ts'
import { product } from '../../../product.ts'
import { sessionDigest, sessionUser } from '../../../platform/auth.ts'
import { permissions } from '../../../platform/roles.ts'
import { read } from '../../../platform/db/select.ts'
import { publicProviders } from '../../../platform/features.ts'
import { policy } from '../../../platform/identity/control.ts'
import { enabledEmailOtp } from '../../../platform/identity/otp.ts'
import { check, context, oauthNames, sandbox } from '../../../platform/model.ts'
import { requestSettings, settingsEnabled } from '../../../platform/settings.ts'
import { publicPresentation, readPresentation } from '../../../platform/site-presentation.ts'
import { catalog } from '../domain/catalog.ts'
import { activeMembership, publicOrder } from '../domain/view.ts'
import type { AccessSnapshot } from '../contracts/access.ts'
import { accessRights, catalogPreview } from './db/selection.ts'

// 独立产品前台只读取当前账户权益与公开报价，不加载后台统计、活动历史或凭据。
export async function accessRoute({path, req, store, env: deployment}: HttpContext) {
  if (path !== '/api/access' || !product.lifetime) return
  check(!req.headers.has('authorization'), '需要浏览器会话', 403)
  const session = await sessionDigest(req)
  const s = await read(store, async q => {
    await q.identity({session})
    const user = sessionUser(q.s,session)
    await catalogPreview(q)
    if (user) await accessRights(q, await q.space(user.id))
    if (settingsEnabled(deployment)) await q.credentials()
  },{workspaces:[]})
  const user = sessionUser(s,session)
  const env = await requestSettings(store,deployment,s)
  const ctx = context(s,env,user)
  const id = product.lifetime.id
  const plan = catalog(s.domain, ctx.providers?.cnyPrices).find(p => p.id === id && p.enabled)
  const latest = s.domain.lifetimeOrder
  const order = latest && publicOrder(latest)
  const member = user && activeMembership(s.domain, user.id, ctx.now)
  const membership = member?.planId === id ? member : null
  const entitlement = order?.status === 'paid' ? 'lifetime' :
    membership?.status !== 'active' ? 'free' : membership.source === 'trial' ? 'trial' : 'member'
  const providers = publicProviders(s.domain,env)
  const sandboxMode = sandbox(env)
  const checkouts = !plan || providers.salesPaused ? [] : sandboxMode ? ['sandbox'] : (providers.payments ?? []).filter(channel =>
    channel === 'creem' ? providers.creemOneTimePlans?.includes(plan.id)
      : ['wechat','alipay'].includes(channel) ? !!plan.cnyPrice : true)
  const result: AccessSnapshot = {
    user: user && {id:user.id, email:user.email, name:user.name, avatarId:env.fileReadChecks?.avatars ? user.avatarId : undefined},
    operator:!!user && (user.role==='admin' || !!permissions(s,user)?.length),
    registration:policy(env), oauth:oauthNames(env), emailOtp:enabledEmailOtp(env),
    selfServiceDeletion:!!product.selfServiceDeletion,
    sandbox:sandboxMode, salesPaused:!!providers.salesPaused, checkouts,
    plan:plan ? {id, name:plan.name, price:plan.price, cnyPrice:plan.cnyPrice, credits:plan.credits} : null,
    order:order ? {
      id:order.id, planId:order.planId, amount:order.amount, currency:order.currency, cnyPrice:order.cnyPrice,
      status:order.status, createdAt:order.createdAt, paidAt:order.paidAt, refundedAt:order.refundedAt,
      paymentProvider:order.paymentProvider, paymentMode:order.paymentMode, paymentProcessing:order.paymentProcessing,
      paymentExpiresAt:order.status==='pending' ? latest?.checkout?.expiresAt : undefined,
    } : null,
    membership:membership && {
      planId:membership.planId, name:membership.name, source:membership.source,
      status:membership.status, expiresAt:membership.expiresAt,
    },
    entitlement, site:publicPresentation(await readPresentation(store)),
  }
  return Response.json(result,{headers:{'cache-control':'private, no-store'}})
}

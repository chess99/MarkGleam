import { configuredOrigin } from '../../../contracts/site-origin.ts'
import { localized } from '../../../locale.ts'
import { sessionDigest, sessionUser, verifyPassword } from '../../../platform/auth.ts'
import { accountMail, sendMail } from '../../../platform/account-mail.ts'
import { isOwner, requestSettings, cloudflareAdminEnabled } from '../../../platform/settings.ts'
import { check, cookie, cookieValue, record, secret, throttle, type Input, type Settings } from '../../../platform/model.ts'
import { derive, seal, type Sealed } from '../../../platform/credential-seal.ts'
import { read, write } from '../../../platform/db/select.ts'
import { requestLanguage } from '../../../platform/request-locale.ts'
import { readPresentation } from '../../../platform/site-presentation.ts'
import { HttpError, type RelationalDb } from '../../../platform/storage.ts'
import {
  authorization,
  callback,
  exchange,
  locked,
  redirectTo,
  revoke,
  saved,
  siteFilesLocked,
  type Access,
  type Connection,
  type ConnectionKey,
  type Pending,
  type Service,
} from './connect.ts'
import { selection, supplied, invalid } from './selection.ts'

const expired = '授权已过期或已更改，请重新连接'
const mismatch = '凭据已变化，请刷新后重试'
const slot = (service: Service): ConnectionKey => ('cf:' + service) as ConnectionKey
const draft = (service: Service): ConnectionKey => ('pending:' + service) as ConnectionKey
const cookieName = (service: Service) => '__Host-tenon-connect-' + service
const redirect = (service: Service, locale: string, outcome: string, clear = false) => {
  const params = new URLSearchParams({ cloudflare: service, outcome })
  const headers = new Headers({
    location: localized('/admin/settings', locale === 'zh') + '?' + params,
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  })
  if (clear) headers.set('set-cookie', cookieName(service) + '=; Secure; HttpOnly; Path=/; Max-Age=0; SameSite=Lax')
  return new Response(null, { status: 303, headers })
}

export async function cloudflareAdmin(db: RelationalDb, env: Settings, req: Request, input?: Input) {
  const url = new URL(req.url),
    origin = configuredOrigin(env),
    locale = requestLanguage(req)
  const returning = /^\/api\/admin\/cloudflare-(email|r2)\/callback$/.exec(url.pathname)?.[1] as Service | undefined
  check(
    cloudflareAdminEnabled(env) && origin === url.origin && url.protocol === 'https:' && !req.headers.has('authorization'),
    '未开放凭据管理',
    403,
  )
  const session = await sessionDigest(req)
  const snapshot = await read(
    db,
    async (q) => {
      await q.identity({ session }, true)
      await q.credentials()
    },
    { workspaces: [] },
  )
  const owner = sessionUser(snapshot, session)
  if (returning && !isOwner(snapshot, env, owner)) return redirect(returning, locale, 'expired', true)
  check(isOwner(snapshot, env, owner), '需要站点所有者登录', 403)
  const actor = owner.id,
    password = snapshot.passwords[actor]
  const { key, sign } = await derive(env)
  const vault = snapshot.credentials
  const binding = (service: Service) => sign(['cloudflare', origin, service, session, actor, password])
  const readConnection = (service: Service) => saved<Connection>(key, slot(service), vault)
  const readFlow = (service: Service) => saved<Pending>(key, draft(service), vault)
  const respond = (data: unknown) => Response.json(data, { headers: { 'cache-control': 'no-store' } })
  async function summary(service: Service) {
    const connection = await readConnection(service)
    const pending = await readFlow(service)
    const auth = authorization(env, service)
    return {
      service,
      method: auth?.method,
      broker: auth?.method === 'broker' ? auth.issuer : undefined,
      callback: callback(env, service),
      locked: locked(env, service),
      siteFilesLocked: siteFilesLocked(env),
      sender: service === 'email' ? env.EMAIL_FROM : undefined,
      pending: !!pending?.access && pending.expires > Date.now() && pending.binding === (await binding(service)),
      connection: connection && {
        version: connection.version,
        method: connection.method,
        createdAt: connection.createdAt,
        ...(connection.service === 'email'
          ? { from: connection.from }
          : {
              bucket: connection.location.bucket,
              prefix: connection.location.prefix,
              domain: connection.location.publicUrl,
              siteFiles: connection.location.siteFiles,
            }),
      },
    }
  }
  if (!returning && !input) return respond({ email: await summary('email'), r2: await summary('r2') })
  const service = returning ?? input?.service
  check(service === 'email' || service === 'r2', invalid)
  const id = slot(service),
    temp = draft(service)
  const config = authorization(env, service)
  const current = await readConnection(service)
  const flow = await readFlow(service)
  let expected = vault?.[temp]
  async function commit(action: string, change: { flow?: Pending | null; connection?: Connection | null }) {
    const next = change.flow ? await seal(key, temp, JSON.stringify(change.flow)) : undefined
    const active = change.connection ? await seal(key, id, JSON.stringify(change.connection)) : undefined
    await write(
      db,
      async (q) => {
        await q.identity({ session }, true)
        await q.credentials()
      },
      (s) => {
        const user = sessionUser(s, session)
        check(isOwner(s, env, user) && user.id === actor && s.passwords[actor] === password, expired, 403)
        // 回调与其他标签页的配置变更互斥。临时票据只可消费一次。
        check(
          s.credentials?.[id]?.box === vault?.[id]?.box && s.credentials?.[temp]?.box === expected?.box,
          mismatch,
          409,
        )
        s.credentials ??= {}
        if (change.flow !== undefined) {
          if (next) s.credentials[temp] = next
          else delete s.credentials[temp]
        }
        if (change.connection !== undefined) {
          if (active) s.credentials[id] = active
          else delete s.credentials[id]
        }
        record(s, actor, 'settings.cloudflare.' + service + '.' + action)
      },
      { global: true },
    )
    expected = next
  }
  const proof = await binding(service)
  async function replace(connection: Connection) {
    await commit(connection.method === 'manual' ? 'manual' : 'connect', { flow: null, connection })
    if (current?.access.refresh && current.access.refresh !== connection.access.refresh)
      return revoke(env, connection.service, current.access)
  }
  const valid =
    flow &&
    flow.expires > Date.now() &&
    flow.binding === proof &&
    flow.prior === current?.version &&
    flow.issuer === config?.issuer &&
    flow.method === config.method
  if (returning) {
    const params = url.searchParams
    const state = params.get('state')
    if (
      !flow ||
      !valid ||
      flow.access ||
      !state ||
      params.getAll('state').length !== 1 ||
      state !== flow.state ||
      cookieValue(req, cookieName(service)) !== (await sign([state, proof]))
    )
      return redirect(service, locale, 'expired')
    const back = (outcome: string) => redirect(service, flow.locale, outcome, true)
    try {
      await commit('consume', { flow: null })
      if (params.has('error')) return back(params.get('error') === 'access_denied' ? 'denied' : 'error')
      const code = params.get('code')
      if (
        locked(env, service) ||
        !code ||
        params.getAll('code').length !== 1 ||
        !(flow.method === 'broker' ? /^[\w-]{24,128}$/ : /^[!-~]{8,4096}$/).test(code)
      )
        return back('error')
      const result = await exchange(env, service, flow, code)
      if (flow.method === 'broker') {
        const connection = supplied(env, service, 'broker', result)
        const revoked = await replace(connection)
        return back(revoked === false ? 'review' : 'connected')
      }
      const access = result as Access
      await commit('select', {
        flow: { ...flow, state: '', verifier: '', access, expires: Math.min(access.expires!, Date.now() + 600000) },
      })
      return back('select')
    } catch (e) {
      return back(e instanceof HttpError && e.status === 409 ? 'changed' : 'error')
    }
  }
  check(input && req.method === 'POST' && req.headers.get('origin') === origin, invalid, 403)
  const action = input.action
  check(['start', 'manual', 'test', 'disconnect', 'options', 'finish', 'cancel'].includes(String(action)), invalid)
  check(!locked(env, service) || action === 'disconnect' || action === 'cancel', '此项不可在后台修改', 403)
  if (action === 'options' || action === 'finish' || action === 'cancel') {
    check(valid && flow?.access, expired, 409)
    await throttle(db, 'cloudflare:select:' + actor, 60)
    if (action === 'cancel') {
      await commit('cancel', { flow: null })
      return respond({ ok: true, revoked: await revoke(env, service, flow.access) })
    }
    const data = await selection(env, service, flow.access, input, action === 'finish')
    if (action === 'options') return respond(data)
    check(data.connection, invalid)
    const revoked = await replace(data.connection)
    return respond({ ok: true, ...(revoked === false && { review: true }) })
  }
  check(current?.version === input.version, mismatch, 409)
  await throttle(db, 'settings:' + actor, 15, 600000)
  await verifyPassword(input.password, password)
  if (action === 'start') {
    check(config, '请先配置 Cloudflare OAuth 客户端或授权服务', 503)
    const pending: Pending = {
      method: config.method,
      issuer: config.issuer,
      prior: current?.version,
      state: secret(),
      verifier: secret(),
      expires: Date.now() + 600000,
      binding: proof,
      locale,
    }
    const target = await redirectTo(env, service, pending, (await readPresentation(db)).brand)
    const stamp = await sign([pending.state, proof])
    await commit('start', { flow: pending })
    return Response.json(
      { url: target },
      { headers: { 'cache-control': 'no-store', 'set-cookie': cookie(req, cookieName(service), stamp, 600) } },
    )
  }
  if (action === 'manual') {
    const connection = supplied(env, service, 'manual', input)
    const revoked = await replace(connection)
    return respond({ ok: true, ...(revoked === false && { review: true }) })
  }
  check(current, '请先连接服务', 409)
  if (action === 'disconnect') {
    await commit('disconnect', { flow: null, connection: null })
    return respond({ ok: true, revoked: await revoke(env, service, current.access) })
  }
  check(action === 'test', invalid)
  const requestId = req.headers.get('idempotency-key')
  check(requestId && /^[!-~]{1,128}$/.test(requestId), '缺少有效的幂等键')
  const once = await sign(['cloudflare-test', actor, service, requestId])
  check((await db.count(once, Date.now() + 86400000)) === 1, '测试已提交，请勿重复发送', 409)
  const effective = await requestSettings(db, env, snapshot)
  if (service === 'email') {
    const mail = accountMail(effective)
    check(mail.mode === 'configured' && mail.provider === 'cloudflare', '请检查发件人和回复地址', 409)
    const subject = locale === 'zh' ? 'Cloudflare 发信测试' : 'Cloudflare email test'
    const text =
      locale === 'zh' ? '这封邮件用于确认站点的发信设置。' : 'This message checks the email settings for your site.'
    check(
      await sendMail(mail, owner.email, { subject, text, html: '<p>' + text + '</p>' }),
      '测试邮件未被接受，请检查发信权限和发件域名',
      502,
    )
  } else {
    check(current.service === 'r2', invalid)
    check(effective.testR2, '请先连接服务', 409)
    await effective.testR2()
  }
  // 外部操作已完成，刷新令牌或切换配置都不应再次触发测试。
  await write(
    db,
    async () => {},
    (s) => record(s, actor, 'settings.cloudflare.' + service + '.test'),
    { global: true },
  )
  return respond({ ok: true })
}

import { view, type User } from '../domain/index.ts'
import { accountMail } from './account-mail.ts'
import { publicProviders } from './features.ts'
import { policy as registrationPolicy, enabledOneTap } from './identity/control.ts'
import { enabledEmailOtp } from './identity/otp.ts'
import { context, oauthNames, sandbox, type SelectedRecords, type Settings } from './model.ts'
import { localizedResults, type Language } from './request-locale.ts'

// 匿名 SSR、登录首屏和浏览器刷新共享一份公开字段清单。完整流水和详情从 my.* 分页获取。
export function browserView(s: SelectedRecords, env: Settings, user: User | null, route: string | undefined, lang: Language) {
  const { admin, tasks, ledger, submissions, notifications, timeline, ...other } = view(s.domain, context(s, env, user))
  const data = {
    ...other,
    ...(admin && (route === undefined || route === '/admin' || route.startsWith('/admin/')) && {admin}),
    ...(tasks && { tasks: tasks.map(({userId, finishedAt, style, ...item}) =>
      ({ ...item, ...((item.kind === 'image' || style !== 'alpine:3:4') && {style}) })) }),
    ...(ledger && { ledger: ledger.map(({ userId, sourceId, ...item }) => item) }),
    ...(submissions && { submissions: submissions.map(({ body, ...item }) => item) }),
    notifications: (route === undefined || route === '/settings/inbox' ? notifications : [])
      .map(({ id, read, title, createdAt }) => ({ id, read, title, createdAt })),
    timeline: timeline.map(({ id, body, createdAt }) => ({ id, body, createdAt })),
  }
  localizedResults('state', data, lang)
  return {
    user, data,
    uploads: {
      avatars: !!user && !!env.fileReadChecks?.avatars,
      tickets: !!user && !!env.fileReadChecks?.tickets,
      blog: !!user && !!env.fileReadChecks?.blog,
    },
    sandbox: sandbox(env),
    oauth: oauthNames(env),
    accountMail: accountMail(env).mode,
    emailOtpEnabled: enabledEmailOtp(env),
    registration: registrationPolicy(env),
    googleOneTapClient: enabledOneTap(env),
    providers: publicProviders(s.domain, env),
  }
}

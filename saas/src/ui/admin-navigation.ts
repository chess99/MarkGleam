import { History as HistoryIcon, KeyRound, LayoutDashboard, Mail, Settings2, ShieldCheck, Users, type LucideIcon } from 'lucide-react'
import { delegations } from '../contracts/capabilities.ts'
import { product } from '../product.ts'
import { uiModules } from './routes'
import type { State } from './common'

type MenuItem = [string, string, LucideIcon]
export const adminPath = (section: string) => section === 'overview' ? '/admin' : '/admin/' + section

// 深链接与导航共用相同的功能和角色条件。每个操作在服务端独立复核权限。
export function adminNavigation(state: State, path: string, t: (zh:string,en:string) => string) {
  const {sandbox, admin, permissions = []} = state
  const selected = path.slice('/admin/'.length)
  const items = (group: string): MenuItem[] =>
    uiModules.flatMap(module => (module.menu ?? []).filter(([slot]) => slot === group)
      .map(([, key, zh, en, icon]): MenuItem => [key, t(zh, en), icon]))
  const sections: [string, MenuItem[]][] = [
    [
      t('工作区', 'Workspace'),
      [
        ['overview', t('概览', 'Overview'), LayoutDashboard],
        ['users', t('用户', 'Users'), Users],
        ['timeline', t('用户时间线', 'Timeline'), HistoryIcon],
        ...items('workspace'),
      ],
    ],
    [
      t('商品与交易', 'Commerce'),
      [
        ...items('commerce'),
      ],
    ],
    [
      t('内容', 'Content'),
      [
        ...items('content'),
      ],
    ],
    [
      t('系统', 'System'),
      [
        ['roles', t('权限组', 'Roles'), ShieldCheck],
        ...items('system'),
        ['audit', t('审计', 'Audit'), HistoryIcon],
        ['services', t('服务', 'Services'), Settings2],
        ['presentation', t('站点设置', 'Site settings'), Settings2],
        ['settings', t('服务配置', 'Configuration'), KeyRound],
        ['invitations', t('注册邀请', 'Registration invitations'), KeyRound],
        ['deliveries', t('通知投递', 'Deliveries'), Mail],
      ],
    ],
  ]
  const allowed = ([key]: MenuItem) =>
    !(product.lifetime && ['credits','subscriptions'].includes(key)) &&
    (key !== 'presentation' || Boolean(admin?.listPageSize)) &&
    (key !== 'settings' || Boolean((admin?.canManageSettings || admin?.settings) && !sandbox)) &&
    (key !== 'invitations' || Boolean(admin?.auth?.invitations)) &&
    (admin ? key !== 'timeline' : permissions.some(scope => delegations.get(scope)?.section === key))
  const groups = sections.map(([group, links]): [string, MenuItem[]] => [group,links.filter(allowed)])
    .filter(([, links]) => links.length)
  const choices = groups.flatMap(([, links]) => links)
  const target = selected ? choices.find((item) => item[0] === selected) : choices[0]
  return {groups, target}
}

import { useState, type ReactNode } from 'react'
import { Bell, ChevronDown, LayoutDashboard, PanelLeft, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react'
import { Button } from '../components/ui/button'
import { ClientControls } from '../components/blocks/client-controls'
import { titleStyle } from '../components/blocks/document-page'
import { Link } from './navigation'
import { canUseAgents } from '../product'
import { uiModules } from './routes'
import { Modal, useUi } from './common'

type Item = [href: string, label: string, icon: LucideIcon]

export function SettingsLayout({children, title, action}: {children: ReactNode; title: string; action?: ReactNode}) {
  const {path, t, state: {user, permissions}} = useUi()
  const [open, setOpen] = useState(false)
  const account: Item[] = [
    ['/settings', t('概览','Overview'), LayoutDashboard],
    ['/settings/profile', t('个人资料', 'Profile'), UserRound],
    ['/settings/security', t('登录与安全','Security'), ShieldCheck],
    ['/settings/inbox', t('通知', 'Inbox'), Bell],
  ]
  const business = uiModules
    .filter(module => module.feature !== 'agents' || canUseAgents(user))
    .flatMap(module => module.account ?? [])
    .sort(([a],[b]) => a-b)
    .map(([,href,zh,en,icon]): Item => [href,t(zh,en),icon])
  const admin: Item[] = user?.role === 'admin' || permissions?.length
    ? [['/admin', t('管理后台','Admin'), PanelLeft]] : []
  const label = t('账户导航', 'Account navigation')
  const links = <nav aria-label={label} className="grid divide-y divide-border">
    {[account,business,admin].filter(group => group.length).map(group => (
      <div key={group[0][0]} className="grid gap-1 py-3 first:pt-0">
        {group.map(([href,text,Icon]) => (
          <Link key={href} to={href} aria-current={href === path ? 'page' : undefined} onClick={() => setOpen(false)}
            className="flex min-h-11 items-center gap-3 rounded-control px-3 font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent-foreground">
            <Icon className="size-[17px] shrink-0" aria-hidden />{text}
          </Link>
        ))}
      </div>
    ))}
  </nav>
  return (
    <div className="mx-auto grid w-full max-w-[1200px] min-w-0 items-start gap-7 px-4 pt-6 pb-20 sm:px-7 md:grid-cols-[205px_minmax(0,1fr)] md:gap-10 md:pt-10">
      <aside className="hidden md:sticky md:top-6 md:block md:max-h-[calc(100dvh-3rem)] md:overflow-y-auto">
        <p className="truncate px-3 pb-5 font-semibold">{user?.name}</p>
        {links}
      </aside>
      <main className="grid min-w-0 gap-5 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className={titleStyle}>{title}</h1>
          <ClientControls>
            <Button className="w-fit md:hidden" size="sm" variant="outline" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(true)}>
              {label}<ChevronDown aria-hidden />
            </Button>
            {action}
          </ClientControls>
        </div>
        <ClientControls>{children}</ClientControls>
      </main>
      {open && <Modal title={label} close={() => setOpen(false)}>{links}</Modal>}
    </div>
  )
}

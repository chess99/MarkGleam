// Adapted for MarkGleam. See saas/NOTICE.
import { authSearch } from '../../auth-return'
import { surfaceVisible } from '../../contracts/site-presentation'
import { useEffect, useRef, useState } from 'react'
import { Link } from '../../ui/navigation'
import { Link as RouterLink, useHydrated, useLocation } from '@tanstack/react-router'
import { Bell, ChevronDown, Coins, Globe2, LogOut, Menu, Moon, Sun } from 'lucide-react'
import { enabled, product } from '../../product'
import { localized, unprefixed } from '../../locale'
import { navigation } from '../../ui/routes'
import { useUi } from '../../ui/common'
import { Button, buttonVariants } from '../ui/button'

export function Header({ theme, toggle }: { theme: string; toggle: () => void }) {
  const {
    state: { user, data, permissions, site, registration, uploads },
    t,
    en,
    path,
    run,
    go,
  } = useUi()
  const alternate = useLocation({ select: location => localized(unprefixed(location.pathname), en) })
  const after = authSearch(path, useLocation({select: location => location.searchStr}))
  const ready = useHydrated()
  const [menu, show] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => show(false), [path])
  useEffect(() => {
    const hide = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) show(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (menu && e.key === 'Escape' && ref.current?.contains(document.activeElement)) { show(false); toggleRef.current?.focus() }
    }
    document.addEventListener('click', hide)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('click', hide)
      document.removeEventListener('keydown', esc)
    }
  }, [menu])
  const authPage = path === '/sign-in' || path === '/sign-up'
  const signup = registration === 'invite' ? t('邀请注册', 'Join by invitation') : t('免费注册', 'Sign up')
  const lifetimeOwner = product.lifetime && data.lifetimeOrder?.status === 'paid'
  const links = [
    ['/', t('返回编辑器', 'Back to editor')],
    ...navigation(t),
    ...(product.externalApp ? [['/help', t('帮助中心', 'Help')]] : [['/docs', t('文档', 'Docs')]]),
  ]
    .filter(([href]) => (!lifetimeOwner || href !== '/pricing') && surfaceVisible(href,site))
    .map(([href, title]) => (
      product.externalApp && href === '/' ?
        <a key={href} className="py-2 hover:text-accent-foreground" href={product.externalApp.home[en?1:0]}>{title}</a>
        : product.externalApp && href==='/pricing'
        ? <a key={href} className="hover:text-accent-foreground" href={product.externalApp.pricing[en?1:0]}>{title}</a>
        : <Link key={href} to={href} aria-current={path === href ? 'page' : undefined} className="relative flex h-full items-center py-2 text-muted-foreground hover:text-accent-foreground aria-[current=page]:text-foreground min-[951px]:aria-[current=page]:after:absolute min-[951px]:aria-[current=page]:after:inset-x-0 min-[951px]:aria-[current=page]:after:bottom-0 min-[951px]:aria-[current=page]:after:h-[3px] min-[951px]:aria-[current=page]:after:bg-mark" >
        {title}
      </Link>
    ))
  return (
    <header data-slot="site-header" className="relative z-20 flex h-(--head) items-center gap-[clamp(16px,3vw,70px)] border-b border-border bg-card px-5 sm:px-9 xl:px-[max(3rem,calc((100vw-1184px)/2))] max-[600px]:gap-2 max-[355px]:px-2">
      {product.externalApp ? <a aria-label={site.brand} className="flex min-w-0 items-center gap-2 font-extrabold tracking-tight text-xl max-[480px]:text-base" href={product.externalApp.home[en?1:0]}>
        <img src="/favicon.svg" className="shrink-0" alt="" width="32" height="32"/><b className="truncate max-[360px]:hidden">{site.brand}</b>
      </a> : <Link className="flex min-w-0 items-center gap-2 font-extrabold tracking-tight whitespace-nowrap text-[21px] max-[600px]:text-[18px]" to="/">
        <img src="/favicon.svg" alt="" width="40" height="42" className="h-auto w-[33px] shrink-0 max-[600px]:w-7" />
        <b className="truncate font-extrabold">{site.brand}</b>
        {!en && site.brandZh && <span className="text-base max-[600px]:hidden">{site.brandZh}</span>}
      </Link>}
      <nav aria-label={t('主导航', 'Main navigation')} className="hidden h-full shrink-0 items-center gap-[clamp(16px,2vw,46px)] font-semibold min-[951px]:flex">{links}</nav>
      <div className="ml-auto flex shrink-0 items-center gap-3 max-[600px]:gap-2 [&_svg]:size-[17px] [&_svg]:shrink-0">
        <RouterLink className="inline-flex min-h-10 items-center gap-1 text-sm text-muted-foreground hover:text-accent-foreground"
          to={alternate} search={true} hash={true} resetScroll={false} hrefLang={en ? 'zh-CN' : 'en'} title={t('English', '简体中文')}>
          <Globe2 aria-hidden="true" className="max-[480px]:hidden" />{t('EN', '中文')}
        </RouterLink>
        <Button variant="ghost" size="icon" disabled={!ready} onClick={toggle} title={t('切换主题', 'Toggle theme')}>
          {theme === 'dark' ? <Sun /> : <Moon />}
        </Button>
        <i aria-hidden="true" className="h-4 w-px bg-border max-[600px]:hidden"/>
        {user ? (
          <>
            {enabled('billing') && (
              <Link className="flex items-center gap-1 rounded-full bg-accent px-2.5 py-1.5 font-semibold text-accent-foreground" to={product.lifetime ? '/settings/billing' : '/settings/credits'}>
                {product.lifetime ? (data.lifetimeOrder?.status==='paid' || data.membership?.status==='active'
                  ? 'PRO' : t('免费版','Free')) : <><Coins />{data.balance}</>}
              </Link>
            )}
            <Link to="/settings/inbox" className="inbox relative grid size-10 place-items-center rounded-control hover:bg-muted max-[600px]:hidden" title={t('通知', 'Inbox')}
              aria-label={data.unread ? t('通知，有未读消息','Inbox, unread messages') : t('通知','Inbox')}>
              <Bell />
              {data.unread && <b className="absolute top-1.5 right-1.5 size-2 rounded-full bg-mark"/>}
            </Link>
          </>
        ) : authPage ? null : (
          <>
            <Link to="/sign-in" search={after} className="whitespace-nowrap hover:text-accent-foreground">
              {t('登录', 'Log in')}
            </Link>
            <Link to="/sign-up" search={after} className={buttonVariants({variant:'secondary',size:'sm',className:'min-h-10 px-4 max-[600px]:hidden'})}>
              {signup}
            </Link>
          </>
        )}
        <div ref={ref} className={user ? '' : 'min-[951px]:hidden'}
          onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) show(false) }}>
          <button
            ref={toggleRef} disabled={!ready} aria-controls={menu ? "site-menu" : undefined} className="flex min-h-10 min-w-9 cursor-pointer items-center justify-center gap-2 rounded-control hover:bg-muted"
            aria-label={user ? t('账户菜单，', 'Account menu, ') + user.name : t('菜单','Menu')}
            title={user?.name || t('菜单', 'Menu')}
            aria-expanded={menu}
            onClick={() => show(!menu)}
          >
            {user ? (
              <>
                {uploads?.avatars && user.avatarId?<img className="size-8 rounded-full object-cover" alt="" src={'/api/account/avatar/'+user.avatarId}/>:<b className="grid size-8 place-items-center rounded-full bg-foreground font-semibold text-card">{Array.from(user.name)[0].toUpperCase()}</b>}
                <ChevronDown className="max-[600px]:hidden"/>
              </>
            ) : (
              <Menu aria-hidden="true" />
            )}
          </button>
          {menu && (
            <div id="site-menu" className="absolute top-full right-4 z-30 grid max-h-[min(80dvh,calc(100dvh-var(--head)-1rem))] w-[min(17rem,92vw)] gap-1 overflow-auto rounded-card border border-border bg-popover p-3 shadow-paper [&_a]:rounded-md [&_a]:px-2 [&_a]:py-2.5 [&_a:hover]:bg-muted [&_hr]:my-1 [&_hr]:border-border [&_small]:break-all [&_small]:text-muted-foreground" onClick={() => show(false)}>
              {user && (
                <>
                  <strong className="[overflow-wrap:anywhere]">{user.name}</strong>
                  <small>{user.email}</small>
                  <hr />
                </>
              )}
              <div className="grid min-[951px]:hidden">{links}</div>
              {user ? (
                <>
                  <Link to="/settings">{t('账户概览', 'Account overview')}</Link>
                  {enabled('ai') && <Link to="/studio">{t('作品库', 'Library')}</Link>}
                  {enabled('billing') && <Link to="/settings/billing">{product.lifetime ? t('会员与账单','Membership & billing') : t('账单与积分', 'Billing')}</Link>}
                  <Link to="/settings/profile">{t('账户设置', 'Account settings')}</Link>
                  <Link to="/settings/inbox" className="flex items-center gap-2">{t('通知', 'Inbox')}
                    {data.unread && <span className="rounded-full bg-accent px-2 text-xs font-semibold text-accent-foreground">{t('未读','Unread')}</span>}
                  </Link>
                  {enabled('support') && <Link to="/settings/tickets">{t('支持工单', 'Support')}</Link>}
                  {(user.role === 'admin' || !!permissions?.length) && <Link to="/admin">{t('管理后台', 'Admin')}</Link>}
                  <hr />
                  <Button variant="ghost" className="justify-start"
                    onClick={() =>
                      run('auth/logout', {}, () => {
                        try { for (const item of [
                          'draft',
                          'prompt-text',
                          'prompt-video',
                          'prompt-music',
                          'prompt-image',
                          'chat-id',
                          'chat-draft',
                        ])
                          sessionStorage.removeItem(item)
                        } catch { /* 存储不可用时也要离开已退出的账户页。 */ }
                        if (product.externalApp) location.assign(product.externalApp.home[en?1:0])
                        else go('/')
                      })
                    }
                  >
                    <LogOut />
                    {t('退出登录', 'Log out')}
                  </Button>
                </>
              ) : authPage ? null : (
                <Link to="/sign-up" search={after}>{signup}</Link>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  )
}

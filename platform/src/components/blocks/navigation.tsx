import { authSearch } from '../../auth-return'
import { surfaceVisible } from '../../contracts/site-presentation'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useRouter } from '@tanstack/react-router'
import { Bell, ChevronDown, Coins, Globe2, LogOut, Menu, Moon, Sun } from 'lucide-react'
import { enabled, product } from '../../product'
import { visible } from '../../ui/routes'
import { useUi } from '../../ui/common'
import { Button, buttonVariants } from '../ui/button'

export function Header({ alternateHref, theme, toggle }: { alternateHref: string; theme: string; toggle: () => void }) {
  const {
    state: { user, data, permissions, site },
    t,
    en,
    path,
    run,
    go,
  } = useUi()
  const router = useRouter()
  const after = authSearch(path, useLocation({select: location => location.searchStr}))
  const [menu, show] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => show(false), [path])
  useEffect(() => {
    const hide = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) show(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && ref.current?.contains(document.activeElement)) { show(false); toggleRef.current?.focus() }
    }
    document.addEventListener('click', hide)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('click', hide)
      document.removeEventListener('keydown', esc)
    }
  }, [])
  const links = [
    [product.home === '/' ? '/' : '/create', t('创作台', 'Create')], // @only ai
    ['/chat', t('对话', 'Chat')], // @only ai
    ['/showcase', t('发现', 'Explore')], // @only showcase
    ['/pricing', t('定价', 'Pricing')], // @only billing
    ['/blog', t('博客', 'Blog')], // @only content
    ['/docs', t('文档', 'Docs')],
  ]
    .filter(([href]) => (!product.externalApp || href!=='/docs') && visible(href) && surfaceVisible(href,site))
    .map(([href, title]) => (
      product.externalApp && href==='/pricing'
        ? <a key={href} className="hover:text-accent-foreground" href={product.externalApp.pricing[en?1:0]}>{title}</a>
        : <Link key={href} to={href} aria-current={path === href ? 'page' : undefined} className="relative flex h-full items-center py-2 text-muted-foreground hover:text-accent-foreground aria-[current=page]:text-foreground min-[951px]:aria-[current=page]:after:absolute min-[951px]:aria-[current=page]:after:inset-x-0 min-[951px]:aria-[current=page]:after:bottom-0 min-[951px]:aria-[current=page]:after:h-[3px] min-[951px]:aria-[current=page]:after:bg-mark" >
        {title}
      </Link>
    ))
  return (
    <header data-slot="site-header" className="relative z-20 flex h-(--head) items-center gap-[clamp(16px,3vw,70px)] border-b border-border bg-card px-[clamp(15px,3vw,60px)] max-[600px]:gap-2 max-[355px]:px-2">
      {product.externalApp ? <a className="flex min-w-0 items-center gap-2 font-extrabold tracking-tight text-xl" href={product.externalApp.home[en?1:0]}>
        <img src="/tenon.svg" alt="" width="32" height="32"/><b className="truncate">{site.brand}</b>
      </a> : <Link className="flex min-w-0 items-center gap-2 font-extrabold tracking-tight whitespace-nowrap text-[22px] max-[600px]:text-[19px]" to="/">
        <img src="/tenon.svg" alt="" width="40" height="42" className="h-auto w-[33px] shrink-0 max-[600px]:w-7" />
        <b className="truncate font-extrabold">{site.brand}</b>
        {!en && site.brandZh && <span className="text-base max-[600px]:hidden">{site.brandZh}</span>}
      </Link>}
      <nav aria-label={t('主导航', 'Main navigation')} className="hidden h-full shrink-0 items-center gap-[clamp(16px,2vw,46px)] font-semibold min-[951px]:flex">{links}</nav>
      <div className="ml-auto flex shrink-0 items-center gap-3 max-[600px]:gap-2 [&_svg]:size-[17px] [&_svg]:shrink-0">
        <a className="inline-flex min-h-10 items-center gap-1 text-sm text-muted-foreground hover:text-accent-foreground" href={alternateHref} hrefLang={en ? 'zh-CN' : 'en'}
          onClick={event => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            // Keep mounted forms, dialogs and pagination while the localized loader and head are refreshed.
            const dest = new URL(alternateHref, window.location.origin)
            dest.hash = window.location.hash
            router.history.push(dest.pathname + dest.search + dest.hash)
            void router.invalidate()
          }} title={t('English', '简体中文')}>
          <Globe2 />{t('EN', '中文')}
        </a>
        <Button variant="ghost" size="icon" onClick={toggle} title={t('切换主题', 'Toggle theme')}>
          {theme === 'dark' ? <Sun /> : <Moon />}
        </Button>
        <i aria-hidden="true" className="h-4 w-px bg-border max-[600px]:hidden"/>
        {user ? (
          <>
            {/* @module billing */}
            {enabled('billing') && (
              <Link className="flex items-center gap-1 rounded-full bg-accent px-2.5 py-1.5 font-semibold text-accent-foreground" to="/billing">
                {product.lifetime ? (data.lifetimeOrder?.status==='paid' || data.membership?.status==='active'
                  ? product.lifetime.name : t('免费版','Free')) : <><Coins />{data.balance}</>}
              </Link>
            )}
            {/* @end */}
            <Link to="/inbox" className="inbox relative max-[600px]:hidden" title={t('通知', 'Inbox')}>
              <Bell />
              {data.notifications.some((n) => !n.read) && <b className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-mark"/>}
            </Link>
          </>
        ) : (
          <>
            <Link to="/login" search={after} className="whitespace-nowrap hover:text-accent-foreground">
              {t('登录', 'Log in')}
            </Link>
            <Link to="/register" search={after} className={buttonVariants({variant:'secondary',size:'sm',className:'max-[600px]:hidden'})}>
              {t('免费注册', 'Sign up')}
            </Link>
          </>
        )}
        <div ref={ref} className={user ? '' : 'min-[951px]:hidden'}>
          <button
            ref={toggleRef} aria-controls={menu ? "site-menu" : undefined} className="flex min-h-10 min-w-9 cursor-pointer items-center justify-center gap-2 rounded-control hover:bg-muted"
            title={user?.name || t('菜单', 'Menu')}
            aria-expanded={menu}
            onClick={() => show(!menu)}
          >
            {user ? (
              <>
                {user.avatarId?<img className="size-8 rounded-full object-cover" alt="" src={'/api/account/avatar/'+user.avatarId}/>:<b className="grid size-8 place-items-center rounded-full bg-foreground font-semibold text-card">{Array.from(user.name)[0].toUpperCase()}</b>}
                <ChevronDown className="max-[600px]:hidden"/>
              </>
            ) : (
              <Menu />
            )}
          </button>
          {menu && (
            <div id="site-menu" className="absolute top-full right-4 z-30 grid max-h-[80dvh] w-60 gap-1 overflow-auto rounded-card border border-border bg-popover p-3 shadow-paper [&_a]:rounded-md [&_a]:p-2 [&_a:hover]:bg-muted [&_hr]:my-1 [&_hr]:border-border [&_small]:break-all [&_small]:text-muted-foreground" onClick={() => show(false)}>
              {user && (
                <>
                  <strong>{user.name}</strong>
                  <small>{user.email}</small>
                  <hr />
                </>
              )}
              <div className="grid min-[951px]:hidden">{links}</div>
              {user ? (
                <>
                  {/* @module ai */}
                  {enabled('ai') && <Link to="/studio">{t('作品库', 'Library')}</Link>}
                  {/* @end */}
                  {/* @module billing */}
                  {enabled('billing') && <Link to="/billing">{product.lifetime ? t('会员与账单','Membership & billing') : t('账单与积分', 'Billing')}</Link>}
                  {/* @end */}
                  <Link to="/account">{t('账户概览', 'Account overview')}</Link>
                  <Link to="/settings">{t('账户设置', 'Account settings')}</Link>
                  <Link to="/inbox">{t('通知', 'Inbox')}</Link>
                  {/* @module support */}
                  {enabled('support') && <Link to="/support">{t('支持工单', 'Support')}</Link>}
                  {/* @end */}
                  {(user.role === 'admin' || !!permissions?.length) && <Link to="/admin">{t('管理后台', 'Admin')}</Link>}
                  <hr />
                  <Button variant="ghost" className="justify-start"
                    onClick={() =>
                      run('auth/logout', {}, () => {
                        for (const item of [
                          'draft',
                          'prompt-text',
                          'prompt-video',
                          'prompt-music',
                          'prompt-image',
                          'chat-id',
                          'chat-draft',
                        ])
                          sessionStorage.removeItem(item)
                        if (product.externalApp) location.assign(product.externalApp.home[en?1:0])
                        else go('/')
                      })
                    }
                  >
                    <LogOut />
                    {t('退出登录', 'Log out')}
                  </Button>
                </>
              ) : (
                <Link to="/register" search={after}>{t('免费注册', 'Sign up')}</Link>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  )
}

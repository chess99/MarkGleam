import { lazy, Suspense } from 'react'
import { Link } from './navigation'
import { enabled, product } from '../product'
import { useUi } from './common'
import { PoweredBy } from './PoweredBy'
const Consent=lazy(()=>import('./VisitorConsent').then(m=>({default:m.VisitorConsent})))
export function Footer() {
  const { path,t,en,state:{site,user} }=useUi()
  if(path==='/chat' && !site.integrations) return null
  return <footer className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center gap-x-6 gap-y-4 border-t border-border px-5 pt-7 pb-9 sm:px-9 lg:px-12 text-sm text-muted-foreground [&>a:hover]:text-accent-foreground">
    <div className="mr-auto flex min-w-0 flex-col items-start max-[720px]:w-full">
      <b className="max-w-full text-base font-bold tracking-tight text-foreground [overflow-wrap:anywhere]">{site.brand}</b>
      <PoweredBy className="inline-flex min-h-6 items-center text-xs hover:text-foreground hover:underline underline-offset-4" />
    </div>
    {enabled('support') && path !== '/settings/tickets' && <Link to="/settings/tickets">{t('联系客服','Support')}</Link>}
    {product.externalApp ? <>
      <Link to="/docs">{t('使用指南','Guide')}</Link>
      <a href={product.externalApp.privacy[en?1:0]}>{t('隐私政策','Privacy')}</a>
      <a href={product.externalApp.terms[en?1:0]}>{t('服务条款','Terms')}</a>
    </> : <><Link to="/help">{t('帮助中心','Help')}</Link>
    {enabled('content') && site.journalVisible && <Link to="/cases">{t('应用案例','Use cases')}</Link>}
    <Link to="/changelog">{t('更新日志','Changelog')}</Link><Link to="/privacy">{t('隐私条款','Privacy')}</Link><Link to="/terms">{t('服务约定','Terms')}</Link></>}
    {product.supportEmail?.trim() && <a href={'mailto:' + product.supportEmail.trim()}>{product.supportEmail.trim()}</a>}
    {site.integrations && <Suspense fallback={null}><Consent key={JSON.stringify(site.integrations)} services={site.integrations} guest={!user}/></Suspense>}
  </footer>
}

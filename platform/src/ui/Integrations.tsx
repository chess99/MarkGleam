import { lazy, Suspense } from 'react'
import { Link } from '@tanstack/react-router'
import { enabled, product } from '../product'
import { useUi } from './common'
const Consent=lazy(()=>import('./VisitorConsent').then(m=>({default:m.VisitorConsent})))
export function Footer({identityReady}:{identityReady:boolean}) {
  const { path,t,en,state:{site,user} }=useUi()
  if(path==='/chat' && !site.integrations) return null
  return <footer className="mx-auto flex max-w-[1064px] flex-wrap items-center gap-x-6 gap-y-4 border-t border-border px-[22px] pt-6 pb-8 text-sm text-muted-foreground [&>a:hover]:text-accent-foreground">
    <b className="mr-auto text-base font-bold tracking-tight text-foreground max-[720px]:w-full">{site.brand}</b>
    {product.externalApp ? <>
      {enabled('support') && <Link to="/support">{t('联系客服','Support')}</Link>}
      <a href={product.externalApp.privacy[en?1:0]}>{t('隐私政策','Privacy')}</a>
      <a href={product.externalApp.terms[en?1:0]}>{t('服务条款','Terms')}</a>
    </> : <><Link to="/help">{t('帮助中心','Help')}</Link>
    {enabled('content') && site.journalVisible && <Link to="/cases">{t('应用案例','Use cases')}</Link>}
    <Link to="/changelog">{t('更新日志','Changelog')}</Link><Link to="/privacy">{t('隐私条款','Privacy')}</Link><Link to="/terms">{t('服务约定','Terms')}</Link></>}
    {product.supportEmail?.trim() && <a href={'mailto:' + product.supportEmail.trim()}>{product.supportEmail.trim()}</a>}
    {site.integrations && <Suspense fallback={null}><Consent key={JSON.stringify(site.integrations)} services={site.integrations} guest={identityReady && !user}/></Suspense>}
  </footer>
}

import type { RouterHistory } from '@tanstack/react-router'
import type { Integrations } from '../contracts/site-presentation'
export const providers=['ga4','plausible','clarity','ads','crisp','tawk'] as const
export type Provider=typeof providers[number]
export type Choice=Partial<Record<Provider,boolean>>
export function available(s:Integrations):Record<Provider,string> {
  return {ga4:s.ga4Id,plausible:s.plausibleDomain,clarity:s.clarityId,ads:s.adsenseId,crisp:s.crispId,tawk:s.tawkPath}
}
type Command={ (...args:unknown[]):void;q?:unknown[][] }
type Tcf={gdprApplies?:boolean;cmpStatus?:string;cmpId?:number;listenerId?:number;eventStatus?:string;tcString?:string;purpose?:{consents?:Record<number,boolean>};vendor?:{consents?:Record<number,boolean>}}
declare global {interface Window {
  clarity?:Command; gtag?:Command; dataLayer?:unknown[]
  __tcfapi?:(cmd:string,ver:2,cb:(value:Tcf,ok:boolean)=>void,id?:number)=>void
}}
const marketing=/^\/(?:zh\/)?(?:welcome\/?|$)$/
const counts=new Set(['/welcome','/blog','/showcase','/cases','/pricing','/help','/docs','/terms','/privacy','/changelog'])
function script(src:string) {
  const el=document.createElement('script'); el.async=true; el.src=src; el.referrerPolicy='no-referrer'; if(src.startsWith('https://pagead2.')) el.crossOrigin='anonymous'; document.head.append(el)
  return el
}
// Third-party SDKs cannot be reliably unloaded in a live SPA. Once one runs, every
// route change is a full document navigation. Consent revocation discards the document too.
export function connect(s:Integrations, consent:Choice, path:string, guest:boolean,history:RouterHistory) {
  let alive=true, globals=false, listenerId:number|undefined, adScript=false
  const controller=new AbortController(), cleanups:(()=>void)[]=[]
  const safeRoute=counts.has(path) || path.startsWith('/blog/')
  if(guest && safeRoute && consent.plausible && s.plausibleDomain) {
    const route=path.startsWith('/blog/')?'/blog':path
    void fetch(s.plausibleOrigin+'/api/event',{method:'POST',referrerPolicy:'no-referrer',credentials:'omit',redirect:'error',signal:controller.signal,
      headers:{'Content-Type':'text/plain'},body:JSON.stringify({domain:s.plausibleDomain,name:'pageview',url:location.origin+route})}).catch(()=>{})
  }
  function useGlobal(){
    if(globals) return
    globals=true
    const release=history.block({enableBeforeUnload:false,blockerFn:({nextLocation})=>{
      const dest=new URL(nextLocation.href,location.origin)
      if(dest.origin===location.origin) window.location.assign(dest.href)
      return true
    }})
    cleanups.push(release)
  }
  // Narrow opt-in scope: never attach session replay/ad tags to an interactive,
  // signed-in, parameterized, or private page. No user identifiers are passed.
  const from=document.referrer?new URL(document.referrer):null
  if(guest && path==='/welcome' && marketing.test(location.pathname) && !location.search && !location.hash &&
    (!from || (from.origin===location.origin && marketing.test(from.pathname) && !from.search && !from.hash))) {
    if(consent.ga4 && s.ga4Id) {
      useGlobal(); window.dataLayer??=[]
      window.gtag=function(){ window.dataLayer!.push(arguments) }
      window.gtag('consent','default',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'})
      window.gtag('js',new Date())
      window.gtag('config',s.ga4Id,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false})
      window.gtag('event','page_view',{send_to:s.ga4Id,page_location:location.origin+location.pathname,page_referrer:''})
      script('https://www.googletagmanager.com/gtag/js?id='+s.ga4Id)
    }
    if(consent.clarity && s.clarityId) {
      useGlobal()
      const q:Command=(...args)=>{(q.q??=[]).push(args)}
      window.clarity=q; q('consentv2',{ad_Storage:'denied',analytics_Storage:'granted'})
      script('https://www.clarity.ms/tag/'+s.clarityId)
    }
    // The publisher installs a Google-certified TCF CMP separately. Unknown region,
    // missing consent for Google or a CMP which has not yet resolved => no ad request.
    if(consent.ads && s.adsenseId && s.adsCmpId && window.__tcfapi) {
      const tcf=window.__tcfapi
      tcf('addEventListener',2,(v,ok)=>{
        if(!alive || !v) return
        listenerId=v.listenerId
        const allowed=ok && v.cmpStatus==='loaded' && Number(v.cmpId)===Number(s.adsCmpId) && ['tcloaded','useractioncomplete'].includes(v.eventStatus||'') &&
          (v.gdprApplies===false || (v.gdprApplies===true && !!v.tcString && v.vendor?.consents?.[755] && [1,2,3,4].every(n=>v.purpose?.consents?.[n])))
        if(allowed && !adScript){useGlobal(); adScript=true;script('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client='+s.adsenseId)}
        if(!allowed && adScript) window.location.reload()
      })
    }
  }
  return ()=>{
    alive=false;controller.abort()
    if(listenerId!==undefined) window.__tcfapi?.('removeEventListener',2,()=>{},listenerId)
    cleanups.forEach(fn=>fn())
    if(globals){
      if(s.ga4Id){ Object.assign(window,{['ga-disable-'+s.ga4Id]:true}); window.gtag?.('consent','update',{analytics_storage:'denied'}) }
      window.clarity?.('consentv2',{ad_Storage:'denied',analytics_Storage:'denied'})
      window.location.reload()
    }
  }
}

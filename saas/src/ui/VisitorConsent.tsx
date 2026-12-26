import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import type { Integrations } from '../contracts/site-presentation'
import { Modal, useUi } from './common'
import { Button } from '../components/ui/button'
import { available,connect,providers,type Choice,type Provider } from './visitor-services'
const retention=180*24*60*60*1000
const names:Record<Provider,string>={ga4:'Google Analytics 4',plausible:'Plausible',clarity:'Microsoft Clarity',ads:'Google AdSense',crisp:'Crisp',tawk:'Tawk.to'}
const purpose:Record<Provider,[string,string]>={
  ga4:['统计匿名营销页的浏览。Google 可接收浏览器和网络信息。','Count anonymous marketing page views. Google receives browser and network information.'],
  plausible:['向配置的统计服务器发送公开页面计数，不附带查询串或账户信息。','Send public page counts to the configured analytics host, without query strings or account details.'],
  clarity:['在匿名营销页记录点击及浏览操作，可能使用 Cookie。','Record interactions on anonymous marketing pages, potentially using cookies.'],
  ads:['在匿名营销页显示 Google 广告，可能使用 Cookie；仍需站点的广告同意平台放行。','Show Google ads on anonymous marketing pages, potentially using cookies; the ad consent platform must also approve.'],
  crisp:['主动打开客服后，Crisp 会接收网络信息及你发送的消息。','Crisp receives network information and your messages when you open live chat.'],
  tawk:['主动打开对话后，Tawk.to 会在新窗口接收网络信息及你发送的消息。','Tawk.to receives network information and your messages if you open chat in a new window.'],
}
type RecordValue={until:number; config:string; choice:Choice}
const storageKey='optional-services-v2'
function read(config:string):RecordValue|undefined{
  try{const r=JSON.parse(localStorage.getItem(storageKey)||'null')
    if(r?.config===config && Number.isFinite(r.until) && r.until>Date.now() && r.until<=Date.now()+retention+60000 && r.choice && typeof r.choice==='object')
      return {...r,choice:Object.fromEntries(providers.map(p=>[p,r.choice[p]===true]))}
  }catch{}
}
export function VisitorConsent({services,guest}:{services:Integrations;guest:boolean}){
  const {path,t}=useUi(), {history}=useRouter()
  const config=JSON.stringify(services), channels=available(services)
  const [loaded,ready]=useState(false),[record,set]=useState<RecordValue>(),[draft,edit]=useState<Choice>({}),[modal,open]=useState<''|'choices'|'chat'>('')
  const active=providers.filter(p=>!!channels[p])
  useEffect(()=>{
    const sync=()=>{set(read(config));open('');ready(true)}
    sync()
    const change=(event:StorageEvent)=>{if(!event.key || event.key===storageKey) sync()}
    window.addEventListener('storage',change)
    return ()=>window.removeEventListener('storage',change)
  },[config])
  useEffect(()=>{
    if(!record) return
    return connect(services,record.choice,path,guest,history)
  },[config,record,path,guest,history])
  useEffect(()=>{
    if(!record) return
    const expiry=()=>{if(Date.now()>=record.until) set(undefined)}
    const id=setInterval(expiry,60000); window.addEventListener('focus',expiry)
    return ()=>{clearInterval(id);window.removeEventListener('focus',expiry)}
  },[record])
  function save(choice:Choice){
    const r={config,until:Date.now()+retention,choice:Object.fromEntries(active.map(p=>[p,choice[p]===true]))}
    try{localStorage.setItem(storageKey,JSON.stringify(r))}catch{} set(r);open('')
  }
  const settings=()=>{edit(record?.choice??{});open('choices')}
  return <>
    <Button size="sm" variant="ghost" onClick={settings}>{t('隐私设置','Privacy settings')}</Button>
    {channels.crisp && <Button size="sm" variant="ghost" onClick={()=>record?.choice.crisp?open('chat'):settings()}>{t('在线客服','Live chat')} · Crisp</Button>}
    {channels.tawk && (record?.choice.tawk ? <a href={'https://tawk.to/chat/'+channels.tawk} rel="noreferrer noopener" target="_blank">{t('打开客服','Open chat')} · Tawk.to ↗</a> :
      <Button size="sm" variant="ghost" onClick={settings}>{t('在线客服','Live chat')} · Tawk.to</Button>)}
    {loaded && !record && !modal && <aside aria-label={t('可选 Cookie','Optional cookies')} className="fixed inset-x-3 bottom-3 z-40 mx-auto grid max-w-3xl gap-3 rounded-card border border-border bg-card p-4 text-foreground shadow-paper sm:grid-cols-[1fr_auto]">
      <p>{t('是否允许本站连接可选服务？拒绝不影响账户、支付或浏览。','Allow optional services on this site? You can decline and still browse, pay and use your account.')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={()=>save({})}>{t('全部拒绝','Reject all')}</Button>
        <Button size="sm" variant="outline" onClick={()=>save(Object.fromEntries(active.map(p=>[p,true])))}>{t('全部允许','Accept all')}</Button>
        <Button size="sm" variant="ghost" onClick={settings}>{t('选择服务','Choose services')}</Button>
      </div></aside>}
    {modal==='choices' && <Modal title={t('隐私设置','Privacy settings')} close={()=>open('')}>
      <p>{t('每项服务分别选择。撤销会停止后续连接，已送达的数据不会被自动删除。','Choose services individually. Withdrawal stops future connections; it does not erase data already received.')}</p>
      {active.map(p=><label key={p} className="flex items-start gap-3"><input type="checkbox" className="mt-1 size-4" checked={draft[p]===true} onChange={e=>edit({...draft,[p]:e.target.checked})}/>
        <span><strong>{names[p]}</strong><small className="block text-muted-foreground">{t(...purpose[p])}{p==='plausible' && ' '+services.plausibleOrigin}</small></span></label>)}
      <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={()=>save({})}>{t('全部关闭','Disable all')}</Button><Button onClick={()=>save(draft)}>{t('保存选择','Save choices')}</Button></div>
    </Modal>}
    {modal==='chat' && record?.choice.crisp && <Modal title={t('在线客服','Live chat')} close={()=>open('')}>
      <iframe title="Crisp" className="min-h-[min(65vh,560px)] w-full border-0" sandbox="allow-scripts allow-forms allow-same-origin" referrerPolicy="no-referrer" src={'https://go.crisp.chat/chat/embed/?website_id='+services.crispId}/>
      <Button variant="outline" onClick={()=>save({...record.choice,crisp:false})}>{t('关闭并撤销客服授权','Close and revoke chat access')}</Button>
    </Modal>}
  </>
}

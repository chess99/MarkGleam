// Adapted for MarkGleam. See saas/NOTICE.
import { useMemo, useState } from 'react'
import { Link } from './navigation'
import { useMatches } from '@tanstack/react-router'
import Markdown from 'react-markdown'
import { useUi } from './common'
import { DocumentPage, documentPanel } from '../components/blocks/document-page'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { enabled, product } from '../product'
import docsEn from '../documents/docs.en.md?raw'
import docsZh from '../documents/docs.zh.md?raw'
import { policyDocument } from '../site/policy'
import changesEn from '../documents/changelog.en.md?raw'
import changesZh from '../documents/changelog.zh.md?raw'

const documents:Record<string,readonly [string,string]>={
 '/docs':[docsZh,docsEn],'/terms':policyDocument('terms'),'/privacy':policyDocument('privacy'),'/changelog':[changesZh,changesEn],
}
const routes=['/docs','/privacy','/terms','/changelog']
const anchor=(heading:string)=>heading.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-|-$/g,'')
function parse(raw:string){
  const clean=raw.trim(), [title,...lines]=clean.split(/\r?\n/)
  // Top-level sections are H2 headings; optional module comments must begin a section.
  const result: {id:string;title:string;body:string}[]=[]
  let section:typeof result[number]|undefined,fence:{marker:string;length:number}|undefined
  for (const line of lines) {
    const marker=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if(marker){
      if(!fence)fence={marker:marker[1][0],length:marker[1].length}
      else if(fence.marker===marker[1][0]&&marker[1].length>=fence.length&&!marker[2].trim())fence=undefined
    }
    if(!fence&&/^##\s/.test(line)){
      const name=line.replace(/^##\s+/,'').trim(),slug=anchor(name)||'section'
      let id=slug
      for(let n=2;result.some(x=>x.id===id);n++)id=slug+'-'+n
      section={id,title:name,body:''};result.push(section)
    }else if(section)section.body+=line+'\n'
  }
  const sections=result.filter(section=>{
    const feature=/^\s*<!-- module: ([\w-]+) -->/.exec(section.body)?.[1]
    return !feature||enabled(feature)
  }).map(section=>({...section,body:section.body.replace(/^\s*<!-- module: [\w-]+ -->/,'').trim()}))
  return {title:title.replace(/^#\s+/,''),sections}
}

function Preferences() {
  const {t,en}=useUi()
  const pref=useMatches({select:m=>(m.at(-1)?.loaderData as import('../ssr.ts').RouteData | undefined)?.choices})
  const fields=[
    {name:'measure',legend:t('注册来源统计','Signup source measurement'),active:pref?.measure===true,
      choices:[t('关闭','Off'),t('开启','On')]},
    ...(enabled('affiliate')?[{name:'referral',legend:t('保留邀请链接（30 天）','Remember invitations (30 days)'),active:pref?.referral!==false,
      choices:[t('拒绝','Block'),t('允许','Allow')]}]:[]),
  ]
  return <form className="grid max-w-2xl gap-3 rounded-control border border-border bg-muted p-4" action="/api/acquisition/preferences" method="post" key={String(pref?.measure)+String(pref?.referral)}>
    <h2 id="signup-preferences" className="scroll-mt-24 text-lg font-bold">{t('本网站的来源记录','First-party signup preferences')}</h2>
    <p className="leading-relaxed text-muted-foreground">{t(
      '本站默认使用第一方来源统计，并尊重浏览器的全局隐私控制信号（GPC）。待用来源最多保存 30 天，仅记录来源类型、可用国家代码和可识别的五项 UTM 分类，不保留原始 IP、完整来路网址或自由填写的标签。完成注册后，来源分类可关联到该账户用于注册统计；匿名页面计数仅保存分类总量。关闭后会清除本浏览器尚未用于注册的来源记录，不会删除此前的注册记录。',
      'First-party source measurement is on by default and respects Global Privacy Control (GPC). Pending source data is kept for up to 30 days and includes only source categories, an available country code and recognized values for five UTM dimensions. We do not keep the original IP, complete referring URL or arbitrary tags. After signup, the source classification can be linked to that account for reporting; anonymous page counts contain category totals only. Opting out clears pending source data in this browser without deleting prior signup records.',
    )}</p>
    {fields.map(({name,legend,active,choices})=><fieldset key={name} className="flex flex-wrap gap-4 border-0">
      <legend className="pb-2 text-sm font-bold">{legend}</legend>
      {choices.map((label,i)=><label key={i} className="flex items-center gap-2">
        <input className="accent-mark" type="radio" name={name} value={i} defaultChecked={Number(active)===i}/>{label}
      </label>)}
      {name==='referral'&&<small className="basis-full text-muted-foreground">{t('只在打开含有效邀请码的链接时保存。关闭将清除待用邀请，不改变已有账户关系。','Saved only when a valid invitation is opened. Blocking clears pending invitations and does not change existing accounts.')}</small>}
    </fieldset>)}
    {!enabled('affiliate')&&<input type="hidden" name="referral" value="0"/>}
    <input type="hidden" name="lang" value={en?'en':'zh'}/>
    <Button type="submit" className="w-fit">{t('保存本浏览器的选择','Save for this browser')}</Button>
  </form>
}

export function MarkdownDocument(){
  const {t,en,path}=useUi(),raw=(documents[path]??documents['/docs'])[Number(en)]
  const {title,sections}=useMemo(()=>parse(raw),[raw]),[query,search]=useState('')
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const found=sections.filter(x=>terms.every(term=>(x.title+' '+x.body).toLowerCase().includes(term)))
  const app = product.externalApp!
  const index = en ? 1 : 0
  const targets = [null,app.privacy[index],app.terms[index],app.home[index]+'#/changelog']
  const labels=[t('文档','Docs'),t('隐私','Privacy'),t('约定','Terms'),t('更新日志','Changelog')]
  return <DocumentPage title={title}>
    <nav className="flex flex-wrap items-center gap-3" aria-label={t('文档页面','Document pages')}>
      {routes.map((url,i)=>targets[i] ? <a key={url} href={targets[i]!} className="rounded-control border border-border px-3 py-2 text-sm hover:text-accent-foreground">{labels[i]}</a> : <Link key={url} to={url} aria-current={url===path?'page':undefined} className="rounded-control border border-border px-3 py-2 text-sm hover:text-accent-foreground aria-[current=page]:bg-accent aria-[current=page]:font-bold">{labels[i]}</Link>)}
    </nav>
    <div className="grid min-w-0 items-start gap-5 min-[800px]:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className={documentPanel+' min-[800px]:sticky min-[800px]:top-5'}>
        <label className="grid gap-2 text-sm font-semibold">{t('搜索本页','Search this page')}
          <Input type="search" value={query} onChange={e=>search(e.target.value)} maxLength={120}/>
        </label>
        <nav className="grid gap-2 text-sm" aria-label={t('本页目录','On this page')}>
          {path==='/privacy'&&<a href="#signup-preferences">{t('来源记录','Signup preferences')}</a>}
          {found.map(s=><a key={s.id} href={'#'+s.id} className="hover:text-accent-foreground hover:underline">{s.title}</a>)}
        </nav>
      </aside>
      <article className={documentPanel}>
        {path==='/privacy'&&<Preferences/>}
        {!found.length&&<div className="grid justify-items-start gap-2">
          <p role="status">{t('没有匹配的章节。','No matching sections.')}</p>
          <Button variant="outline" onClick={() => search('')}>{t('清除搜索','Clear search')}</Button>
        </div>}
        {found.map(({id,title,body})=><section key={id} className="grid gap-2">
          <h2 id={id} className="scroll-mt-24 text-xl font-bold tracking-tight">{title}</h2>
          <div className="max-w-[80ch] min-w-0 space-y-3 leading-[1.85] text-muted-foreground [&_ul]:list-disc [&_ol]:list-decimal [&_ol]:ps-6 [&_ul]:ps-6 [&_pre]:overflow-x-auto">
            <Markdown skipHtml disallowedElements={['img','h1','h2']} unwrapDisallowed
              components={{a:({href,children})=>href?.startsWith('/')&&!href.startsWith('//')&&!href.includes('\\')
                ? <a href={href} className="text-accent-foreground underline">{children}</a>
                : href?<a href={href} rel="noreferrer" className="text-accent-foreground underline">{children}</a>:<>{children}</>}}>{body}</Markdown>
          </div>
        </section>)}
      </article>
    </div>
  </DocumentPage>
}

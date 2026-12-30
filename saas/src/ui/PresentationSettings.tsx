import { enabled, product } from '../product'
import { Input, Textarea } from '../components/ui/input'
import { Switch } from '../components/ui/switch'
import { adminStyle as ui, AdminButton, AdminSelect } from '../components/blocks/admin-controls'
import { useState } from 'react'
import type { SiteEditor, SitePresentation } from '../contracts/site-presentation'
import { Busy, request, useRemote, useUi } from './common'

const endpoint = 'admin/site-presentation'

export function PresentationSettings() {
  const { t } = useUi()
  const { value, error, reload } = useRemote<SiteEditor>(endpoint)
  if (error) return <section className={ui.section} role="alert">
    <p className="leading-relaxed text-muted-foreground">{t('无法读取站点设置。请检查管理员权限，或重试。', 'Could not load site settings. Check your administrator access or try again.')}</p>
    <AdminButton onClick={reload}>{t('重新载入', 'Reload settings')}</AdminButton>
  </section>
  if (!value) return <Busy />
  return <Editor key={value.revision} initial={value} reload={reload} />
}

function Editor({ initial, reload }: { initial: SiteEditor; reload: () => void }) {
  const { t, refresh } = useUi()
  const [saved, save] = useState(initial)
  const [draft, edit] = useState(initial.values)
  const [saving, pending] = useState(false)
  const [stale, conflict] = useState(false)
  const [status, report] = useState('')
  const surfaces = ([
    ['content','journalVisible',t('博客和案例','Journal and cases')],
    ['showcase','showcaseVisible',t('项目目录','Project directory')],
    ['ai','chatVisible',t('AI 对话页','AI chat page')],
    ['agents','explorerVisible',t('API 控制台','API console')],
  ] as const).filter(([feature]) => enabled(feature))
  const dirty = (Object.keys(draft) as (keyof SitePresentation)[]).some(k => draft[k] !== saved.values[k])
  function change<K extends keyof SitePresentation>(key: K, value: SitePresentation[K]) {
    edit(s => ({ ...s, [key]: value }))
    report('')
  }
  return <form className="grid w-full max-w-[52rem] min-w-0 gap-5" onSubmit={async e => {
    e.preventDefault()
    if (saving || !dirty || stale) return
    pending(true)
    report('')
    try {
      const result: SiteEditor = await request(endpoint, { revision: saved.revision, values: draft })
      save(result)
      edit(result.values)
      report(t('已保存。新打开的页面会使用这份设置。', 'Saved. Newly opened pages use these settings.'))
      await refresh()
    } catch (err) {
      const code = (err as { status?: number }).status
      if (code === 409) conflict(true)
      else report(code === 400 ? t('请检查文字和选项。文字不能包含网址、HTML 或控制字符。', 'Check the text and selections. Check public IDs, HTTPS origins and plain text.')
        : code === 403 ? t('当前账户没有修改权限。', 'Your account no longer has access to change these settings.')
        : t('未能确认保存结果。请重新载入后核对。', 'Could not confirm the save. Reload to check the current settings.'))
    } finally { pending(false) }
  }}>
    <fieldset className={ui.section} disabled={saving}>
      <legend className="px-2 text-lg font-semibold">{t('品牌与外观', 'Brand and appearance')}</legend>
      {product.externalApp && <p className={ui.note}>{t('外观和公告应用于账户、帮助中心与后台。首页和定价页使用独立的界面设置。', 'Appearance and notices apply to accounts, help and administration. The home and pricing pages use their own settings.')}</p>}
      <label className={ui.label}>{t('站点名称', 'Site name')}<Input name="brand" required maxLength={64} value={draft.brand} onChange={e => change('brand', e.target.value)} /></label>
      <label className={ui.label}>{t('中文别名（可选）', 'Chinese alias (optional)')}<Input name="brandZh" maxLength={64} value={draft.brandZh} onChange={e => change('brandZh', e.target.value)} /></label>
      <AdminSelect label={t('访客初始主题','Initial visitor theme')} name="defaultTheme" disabled={saving} value={draft.defaultTheme}
        options={[{value:'light',label:t('浅色','Light')},{value:'dark',label:t('深色','Dark')},{value:'system',label:t('跟随系统','Follow device')}]}
        onChange={value => change('defaultTheme', value as SitePresentation['defaultTheme'])}/>
      {([
        ['palette',t('配色','Palette'),[['vermilion',t('纸白朱红','Paper & vermilion')],['cobalt',t('钴蓝','Cobalt')],['forest',t('林绿','Forest')]]],
        ['font',t('字体','Typography'),[['humanist',t('人文无衬线','Humanist sans')],['system',t('系统字体','Device font')],['editorial',t('编辑衬线','Editorial serif')]]],
        ['textScale',t('基础字号','Text scale'),[['compact',t('紧凑','Compact')],['standard',t('标准','Standard')],['large',t('较大','Large')]]],
        ['navigation',t('桌面导航','Desktop navigation'),[['header',t('顶栏','Top bar')],['side',t('侧栏','Side rail')]]],
      ] as const).map(([key,label,choices])=><AdminSelect key={key} label={label} name={key} value={draft[key]}
        options={choices.map(([value,label])=>({value,label}))} onChange={v=>change(key,v as typeof draft[typeof key])}/>)}
      <small className={ui.note}>{t('访客自己选过的主题优先。', 'A visitor’s saved theme takes precedence.')}</small>
      <AdminSelect label={t('搜索引擎的默认语言版本','Default language for search engines')} name="discoveryLocale" disabled={saving} value={draft.discoveryLocale}
        options={[{value:'en',label:'English'},{value:'zh-CN',label:'简体中文'}]}
        onChange={value => change('discoveryLocale', value as SitePresentation['discoveryLocale'])}/>
      <small className={ui.note}>{t('仅更改搜索引擎的备用语言链接。中英文地址保持不变。', 'Changes the fallback language link for search engines. English and Chinese URLs stay the same.')}</small>
    </fieldset>
    <fieldset className={ui.section} disabled={saving}>
      <legend className="px-2 text-lg font-semibold">{t('站点公告', 'Site notice')}</legend>
      <AdminSelect label={t('公告状态','Notice visibility')} name="noticeLive" disabled={saving} value={String(draft.noticeLive)}
        options={[{value:'false',label:t('不公开','Private')},{value:'true',label:t('公开','Public')}]}
        onChange={value => change('noticeLive',value === 'true')}/>
      <label className={ui.label}>{t('中文公告', 'Chinese notice')}<Textarea name="noticeZh" required={draft.noticeLive} maxLength={180} rows={2} value={draft.noticeZh} onChange={e => change('noticeZh', e.target.value)} /></label>
      <label className={ui.label}>{t('英文公告', 'English notice')}<Textarea name="noticeEn" required={draft.noticeLive} maxLength={180} rows={2} value={draft.noticeEn} onChange={e => change('noticeEn', e.target.value)} /></label>
      <small className={ui.note}>{draft.noticeLive ? t('保存后，两种语言的公告都会公开显示。', 'Saving publishes both versions of the notice.')
        : t('保存后不向访客显示。只有已验证的站点管理员可读取公告草稿。', 'Hidden from visitors after saving. Only verified site administrators can read the notice draft.')}</small>
    </fieldset>
    <fieldset className={ui.section} disabled={saving}>
      <legend className="px-2 text-lg font-semibold">{t('后台列表', 'Admin lists')}</legend>
      <AdminSelect label={t('默认每页条数','Default rows per page')} name="listPageSize" disabled={saving} value={String(draft.listPageSize)}
        options={[10,20,40].map(size => ({value:String(size),label:String(size)}))}
        onChange={value => change('listPageSize',Number(value) as SitePresentation['listPageSize'])}/>
    </fieldset>
    {surfaces.length > 0 && <fieldset className={ui.section} disabled={saving}>
      <legend className="px-2 text-lg font-semibold">{t('页面可见性','Page visibility')}</legend>
      <p className={ui.note}>{t('关闭后，导航和直接访问均不可用。开启后仍需满足原有访问权限。', 'Hiding a page removes its links and blocks direct visits. Existing permissions still apply when it is visible.')}</p>
      {surfaces.map(([,key,label])=>
        <div className="flex items-center justify-between gap-3" key={key}><span>{label}</span><Switch label={label} checked={draft[key]} onCheckedChange={checked=>change(key,checked)}/></div>)}
    </fieldset>}
    <fieldset className={ui.section} disabled={saving}>
      <legend className="px-2 text-lg font-semibold">{t('可选的第三方服务','Optional third-party services')}</legend>
      <p className={ui.note}>{t('仅填公开 ID，不要填写密钥。留空即停用。访客可以分别拒绝统计、会话回放、广告和客服。广告另需认证的同意平台。','Use public identifiers only, never secrets. Leave an ID blank to disable it. Visitors choose each service separately. Ads also require a certified consent platform.')}</p>
      {([['ga4Id','GA4','G-XXXXXXXXXX'],['plausibleDomain',t('Plausible 站点域名','Plausible site domain'),'journal.example.com'],
        ['plausibleOrigin',t('Plausible 服务地址','Plausible HTTPS origin'),'https://plausible.io'],['clarityId','Microsoft Clarity','project ID'],
        ['adsenseId','Google AdSense','ca-pub-XXXXXXXXXXXXXXXX'],['adsCmpId',t('已认证的 CMP ID','Certified CMP ID'),'TCF CMP ID'],['crispId','Crisp','Website UUID'],['tawkPath','Tawk.to','property-id/widget-id']] as const).map(([key,label,hint])=>
        <label className={ui.label} key={key}>{label}<Input name={key} autoComplete="off" spellCheck={false} placeholder={hint} value={draft[key]} maxLength={280} onChange={e=>change(key,e.target.value.trim())}/></label>)}
    </fieldset>
    <small className={ui.note}>{t('已保存版本', 'Saved revision')}: {saved.revision}</small>
    {stale && <div className={ui.section} role="alert">
      <p className="leading-relaxed text-muted-foreground">{t('其他管理员已保存新版本。你的编辑未覆盖对方的设置。请复制要保留的文字，再载入最新版本。', 'Another administrator saved a newer revision. Your edits did not overwrite it. Copy any text you want to keep before reloading.')}</p>
      <AdminButton type="button" onClick={reload}>{t('载入最新版本', 'Load latest revision')}</AdminButton>
    </div>}
    <div className={ui.group}>
      <AdminButton type="submit" variant="secondary" disabled={saving || !dirty || stale}>{t('保存站点设置', 'Save site settings')}</AdminButton>
      <AdminButton type="button" disabled={saving || stale} onClick={() => { edit(saved.defaults); report(t('已填入项目默认值，保存后才会生效。', 'Project defaults are in the form. Save to apply them.')) }}>
        {t('填入项目默认值', 'Use project defaults')}</AdminButton>
    </div>
    {status && <p role="status">{status}</p>}
  </form>
}

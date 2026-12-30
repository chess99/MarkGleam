import { CategoryCatalog } from './CategoryCatalog'
import { ImageUploader } from '../../../ui/ImageUploader'
import { siteFetch } from '../../../ui/common'
import { useConfirmation } from '../../../components/ui/confirmation'
import { useRef, useState, type ComponentType } from 'react'
import { Link } from '../../../ui/navigation'
import { FilePenLine, Plus } from 'lucide-react'
import { ChoiceField, SearchField, fieldLabel } from '../../../components/blocks/editorial-fields'
import { Button } from '../../../components/ui/button'
import { Badge } from '../../../components/ui/feedback'
import { Input, Textarea } from '../../../components/ui/input'
import { Busy, Empty, Modal, Pager, Retry, request, useRemote, useUi } from '../../../ui/common'
import { AdminList } from '../../../ui/AdminList'

type Preview = ComponentType<{value: string; previewId?: string}>
type Meta = {id: string; slug: string; title: string; head: number; published: number | null; archived_at?: number | null}
type ImageRef = {id: string; size: number}
type Draft = {id: string; slug: string; title: string; category: string; body: string; cover: string; head: number; published: number | null; version: number;
  selected?: number; archived?: boolean; history: {seq: number; title: string}[]; images: ImageRef[]}
type Result = {id: string; version: number; head: number; published: number | null}
type EditorProps = {Preview: Preview; changed: () => void; close: () => void; canArchive: boolean}

export function EditorialDesk({Preview}: {Preview: Preview}) {
  const ask = useConfirmation()
  const {t, state, run} = useUi()
  const [catalog,manage] = useState(false), [editing, edit] = useState(''), [query, search] = useState(''), [page, turn] = useState(0)
  const publish = !!state.admin || !!state.permissions?.includes('post.publish')
  const remove = !!state.admin || !!state.permissions?.includes('post.remove')
  const remote = useRemote<{items: Meta[]; total: number}>(publish ? 'editorial?' + new URLSearchParams({query, offset:String(page * 20)}) : '', undefined, undefined, query ? 180 : 0)
  if (!publish) return <AdminList<Meta> operation="post.list" render={items => items.map(p =>
    <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-3">
      {state.site.journalVisible
        ? <Link className="font-semibold text-accent-foreground hover:underline" to={'/blog/' + encodeURIComponent(p.slug)}>{p.title}</Link>
        : <strong>{p.title}</strong>}
      {remove && <Button variant="outline" size="sm" className="text-destructive" onClick={async () =>
        (await ask(t('移除文章？', 'Remove article?'))) && run('post.remove', {id:p.id})}>{t('移除', 'Remove')}</Button>}
    </div>)}/>
  return <section className="grid min-w-0 gap-4" aria-label={t('文章工作台', 'Editorial desk')}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="w-full sm:max-w-sm"><SearchField label={t('查找文章', 'Find an article')} placeholder={t('查找文章', 'Find an article')}
        value={query} onChange={e => { search(e.target.value); turn(0) }}/></div>
      <div className="flex flex-wrap gap-2">
        {state.admin&&<Button variant="outline" onClick={()=>manage(true)}>{t('管理文章分类','Manage categories')}</Button>}
        <Button onClick={() => edit('new')}><Plus aria-hidden="true"/>{t('新建文章', 'New post')}</Button>
      </div>
    </div>
    {remote.error ? <Retry {...remote}/> : !remote.value ? <Busy/> : remote.value.items.length === 0 ? <Empty>{t('暂无匹配文章', 'No matching articles')}</Empty> :
      <ul className="divide-y divide-border rounded-card border border-border bg-card px-4">
        {remote.value.items.map(p => <li key={p.id} className="flex items-center justify-between gap-3 py-3">
          <div className="grid min-w-0 gap-1"><strong>{p.title}</strong>
            <Badge tone={!p.archived_at && p.published !== null ? (p.head === p.published ? 'success' : 'accent') : 'neutral'}>
              {p.archived_at ? t('已归档', 'Archived') : p.published == null ? t('草稿', 'Draft') :
                p.head !== p.published ? t('有未发布修订', 'Unpublished changes') : t('已发布', 'Published')}
            </Badge></div>
          <Button size="sm" variant="outline" onClick={() => edit(p.id)}><FilePenLine aria-hidden="true"/>{t('编辑', 'Edit')}</Button>
        </li>)}
      </ul>}
    <Pager label={t('文章工作台', 'Editorial desk')} page={page} turn={turn} loading={!remote.value} more={(page + 1) * 20 < Number(remote.value?.total)}/>
    {catalog&&<CategoryCatalog close={()=>manage(false)} changed={remote.reload}/>}
    {editing && <Modal wide title={t('编辑文章', 'Edit post')} close={() => edit('')}><Editor key={editing} id={editing} Preview={Preview} canArchive={remove}
      changed={remote.reload} close={() => { edit(''); remote.reload() }}/></Modal>}
  </section>
}

function Editor({id, ...rest}: EditorProps & {id: string}) {
  const remote = useRemote<Draft>(id === 'new' ? '' : 'editorial/' + id)
  if (id !== 'new' && !remote.value) return remote.error ? <Retry {...remote}/> : <Busy/>
  return <Form initial={remote.value} {...rest}/>
}

function Form({initial, Preview, changed, close, canArchive}: EditorProps & {initial?: Draft}) {
  const ask = useConfirmation()
  const {t, state: { uploads }} = useUi()
  const [id, setId] = useState(initial?.id ?? ''), [version, ver] = useState(initial?.version), [head, setHead] = useState(initial?.head ?? 0)
  const [title, setTitle] = useState(initial?.title ?? ''), [slug, setSlug] = useState(initial?.slug ?? ''), [category, setCategory] = useState(initial?.category ?? '')
  const [body, setBody] = useState(initial?.body ?? ''), [cover, setCover] = useState(initial?.cover ?? ''), [images, setImages] = useState<ImageRef[]>(initial?.images ?? [])
  const [history, setHistory] = useState(initial?.history ?? []), [preview, show] = useState(false), [busy, wait] = useState(false), [msg, note] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const catalog = useRemote<{items:{id:string;name:string;active:boolean}[]}>('editorial/categories')
  function format(prefix:string,suffix='',sample=''){
    const el=area.current
    if(!el)return
    const start=el.selectionStart,end=el.selectionEnd,selected=body.slice(start,end)||sample
    const value=body.slice(0,start)+prefix+selected+suffix+body.slice(end)
    if(value.length>50_000){note(t('正文超过 50,000 字符。','The body exceeds 50,000 characters.'));return}
    setBody(value)
    requestAnimationFrame(()=>{el.focus();el.setSelectionRange(start+prefix.length,start+prefix.length+selected.length)})
  }
  const commands=[
    {label:t('插入二级标题','Insert level-two heading'),mark:'H2',prefix:'\n## ',suffix:'\n',sample:t('标题','Heading')},
    {label:t('加粗','Bold'),mark:'B',prefix:'**',suffix:'**',sample:t('文字','Text')},
    {label:t('斜体','Italic'),mark:'I',prefix:'*',suffix:'*',sample:t('文字','Text')},
    {label:t('引用','Quote'),mark:'❝',prefix:'\n> ',suffix:'\n',sample:t('引用','Quote')},
    {label:t('列表','List'),mark:'•',prefix:'\n- ',suffix:'\n',sample:t('条目','Item')},
    {label:t('代码块','Code block'),mark:'</>',prefix:'\n```\n',suffix:'\n```\n',sample:'code'},
    {label:t('链接','Link'),mark:'↗',prefix:'[',suffix:'](https://example.org)',sample:t('链接文字','Link text')},
  ]
  async function job(fn: () => Promise<void>) {
    if (busy) return
    wait(true); note('')
    try { await fn() } catch (e) { note((e as Error).message) } finally { wait(false) }
  }
  async function save() {
    const r = await request(id ? 'editorial/' + id : 'editorial', {version, title, slug, category, body, cover}) as Result
    setId(r.id); ver(r.version); setHead(r.head); setHistory(h => [{seq:r.head, title}, ...h]); changed()
    return r
  }
  async function publish() {
    const r = await save()
    await request('editorial/' + r.id + '/publish', {version:r.version})
    close()
  }
  function useImage(file: string, asCover: boolean) {
    if (asCover) { setCover(file); return }
    const el = area.current, start = el?.selectionStart ?? body.length, end = el?.selectionEnd ?? start
    const markdown = '![' + t('插图', 'Illustration') + '](/api/blog-images/' + file + ')'
    setBody(body.slice(0, start) + markdown + body.slice(end)); show(false)
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + markdown.length, start + markdown.length) })
  }
  async function loadRevision(value: string) {
    const seq = Number(value)
    if (!seq || !(await ask(t('将此版本复制到编辑器？未保存的编辑会被替换。', 'Copy this revision into the editor? Unsaved edits will be replaced.')))) return
    void job(async () => {
      const r = await request('editorial/' + id + '?revision=' + seq) as Draft
      setTitle(r.title); setCategory(r.category); setBody(r.body); setCover(r.cover)
      setHistory(h => [...new Map([...h, ...r.history].map(v => [v.seq, v])).values()])
      note(t('旧版已载入。保存为新修订后才会生效。', 'Revision loaded. Save it as a new draft to keep it.'))
    })
  }
  const persisted = !!id && head > 0, imgUrl = (v: string) => '/api/editorial/' + id + '/images/' + v
  return <form className="grid min-w-0 gap-3" onSubmit={e => { e.preventDefault(); void job(publish) }}>
    <fieldset disabled={busy} className="grid min-w-0 gap-5 border-0 p-0">
      <label className={fieldLabel}>{t('标题', 'Title')}<Input value={title} onChange={e => setTitle(e.target.value)} required maxLength={200}/></label>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <label className={fieldLabel}>{t('永久路径', 'Slug')}<Input value={slug} onChange={e => setSlug(e.target.value)}
          readOnly={!!id} className="read-only:bg-muted" required maxLength={120} placeholder="new-release"/></label>
        <label className={fieldLabel}>{t('分类', 'Category')}<Input value={category} onChange={e => setCategory(e.target.value)} maxLength={40} list="editorial-category-catalog"/>
          <datalist id="editorial-category-catalog">{catalog.value?.items.filter(c=>c.active).map(c=><option key={c.id} value={c.name}/>)}</datalist>
        </label>
      </div>
      <div className="grid min-w-0 gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className={fieldLabel} htmlFor="post-input">{t('正文', 'Body')} · Markdown</label>
          <Button size="sm" variant="outline" aria-pressed={preview} onClick={() => show(!preview)}>{preview ? t('继续编辑', 'Keep editing') : t('预览', 'Preview')}</Button>
        </div>
        {!preview&&<div className="flex flex-wrap gap-1 rounded-control border border-border bg-muted/45 p-1" role="group" aria-label={t('Markdown 格式','Markdown formatting')}>
          {commands.map(x=><Button key={x.label} size="sm" variant="ghost" title={x.label} aria-label={x.label}
            onClick={()=>format(x.prefix,x.suffix,x.sample)}>{x.mark}</Button>)}
        </div>}
        <Textarea ref={area} id="post-input" value={body} className="font-mono text-sm leading-relaxed" onChange={e => setBody(e.target.value)}
          rows={9} hidden={preview} maxLength={50000}/>
        {preview && <article aria-label={t('草稿预览', 'Draft preview')} className="min-w-0 rounded-control border border-border bg-background p-4">
          <h2 className="text-xl font-bold">{title}</h2>
          {cover && <img src={imgUrl(cover)} alt="" className="my-3 h-auto max-w-full rounded-control"/>}
          <Preview value={body} previewId={id}/>
        </article>}
      </div>
      {uploads.blog && <section className="grid min-w-0 gap-3 rounded-control border border-border p-4">
        <h3 className="font-bold">{t('文章图片', 'Article images')}</h3>
        {!persisted ? <p className="text-sm text-muted-foreground">{t('先保存草稿，即可添加封面和正文插图。', 'Save a draft to add a cover and inline illustrations.')}</p> :
          <><ImageUploader label={t('上传文章图片','Upload article image')} url={'/api/editorial/'+id+'/images'} onUpload={data=>{
            setImages(a=>[data,...a]);note(t('图片已加入本文章，可插入正文或设为封面。','Image ready. Insert it in the body or use it as the cover.'))
          }}/>
          {images.map((v,i) => <div key={v.id} className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <img src={imgUrl(v.id)} alt={t('图片', 'Image') + ' ' + (i + 1)} width="56" height="56" className="size-14 rounded-md bg-muted object-contain"/>
            <Button size="sm" variant="outline" onClick={() => useImage(v.id,false)}>{t('插入正文', 'Insert into body')}</Button>
            <Button size="sm" variant="outline" aria-pressed={cover === v.id} onClick={() => cover === v.id ? setCover('') : useImage(v.id,true)}>
              {cover === v.id ? t('移除封面', 'Remove cover') : t('设为封面', 'Use as cover')}
            </Button>
          </div>)}</>}
      </section>}
      {history.length > 0 && <ChoiceField label={t('历史修订', 'Revision history')} value="" change={loadRevision}
        choices={[{value:'', label:t('选择要查看的版本', 'Choose a revision')}, ...history.map(v => ({value:String(v.seq), label:'v' + v.seq + ' · ' + v.title}))]}/>}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <Button variant="outline" disabled={!title.trim() || !slug.trim()} onClick={() => void job(async () => {
          const r = await save(); note(t('草稿已保存', 'Draft saved') + ' · v' + r.head)
        })}>{t('保存草稿', 'Save draft')}</Button>
        <Button type="submit" disabled={!body.trim()}>{t('发布', 'Publish')}</Button>
        {canArchive && persisted && <Button className="ms-auto text-destructive" variant="ghost" onClick={async () => {
          if ((await ask(t('归档将下架公开页面和图片，保留所有修订。继续？', 'Archive the public page and its images? All revisions are retained.'))))
            void job(async () => { await request('editorial/' + id + '/archive', {version}); close() })
        }}>{t('归档', 'Archive')}</Button>}
      </div>
    </fieldset>
    <p role="status" aria-live="polite" className="text-sm text-accent-foreground">{busy ? t('处理中…', 'Working…') : msg}</p>
  </form>
}

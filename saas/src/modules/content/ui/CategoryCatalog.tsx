import { useState } from 'react'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'
import { Alert } from '../../../components/ui/feedback'
import { Busy,Modal,Retry,request,useRemote,useUi } from '../../../ui/common'

type Category={id:string;name:string;active:boolean}
export function CategoryCatalog({close,changed}:{close:()=>void;changed:()=>void}){
  const {t}=useUi()
  const list=useRemote<{items:Category[]}>('editorial/categories')
  const [edit,select]=useState<Category>(),[name,set]=useState(''),[error,report]=useState(''),[busy,wait]=useState(false)
  async function update(action:'save'|'retire'|'restore',item=edit){
    if(busy)return
    wait(true);report('')
    try{
      await request('editorial/categories',{action,id:item?.id,name})
      select(undefined);set('');list.reload();changed()
    }catch(e){report((e as Error).message)}finally{wait(false)}
  }
  return <Modal title={t('管理文章分类','Manage categories')} close={close}>
    <p className="mb-4 text-sm text-muted-foreground">{t('改名或停用只影响此后选用的分类。既有文章和历史版本保留原分类，按篇编辑并重新发布即可更新。','Renaming or retiring a category affects future selection only. Published articles and revisions keep their labels. Edit and republish a post to update its label.')}</p>
    <form className="mb-4 flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void update('save')}}>
      <label className="grid flex-1 gap-2 text-sm font-semibold">{edit?t('新名称','New name'):t('分类名称','Category name')}
        <Input required maxLength={40} value={name} onChange={e=>set(e.target.value)}/>
      </label>
      <Button type="submit" disabled={busy}>{edit?t('保存名称','Save name'):t('添加分类','Add category')}</Button>
      {edit&&<Button variant="ghost" onClick={()=>{select(undefined);set('')}}>{t('取消','Cancel')}</Button>}
    </form>
    {error&&<Alert tone="danger">{error}</Alert>}
    {list.error?<Retry {...list}/>:!list.value?<Busy/>:!list.value.items.length?
      <p className="text-muted-foreground">{t('尚无目录分类。文章中原有的分类仍可用。','The catalog is empty. Existing article labels remain available.')}</p>:
      <ul className="max-h-[48vh] divide-y divide-border overflow-y-auto">{list.value.items.map(item=><li key={item.id} className="flex flex-wrap items-center gap-2 py-2">
        <b className="min-w-24 flex-1 break-all">{item.name}</b>
        {item.active&&<Button variant="ghost" size="sm" disabled={busy} onClick={()=>{select(item);set(item.name)}} aria-label={t('重命名','Rename')+' '+item.name}>{t('重命名','Rename')}</Button>}
        <Button variant="outline" size="sm" disabled={busy} onClick={()=>void update(item.active?'retire':'restore',item)}
          aria-label={(item.active?t('停用','Retire'):t('恢复','Restore'))+' '+item.name}>{item.active?t('停用','Retire'):t('恢复','Restore')}</Button>
      </li>)}</ul>}
  </Modal>
}

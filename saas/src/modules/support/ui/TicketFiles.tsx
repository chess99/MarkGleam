import { ImageUploader } from '../../../ui/ImageUploader'
import { useId, useState } from 'react'
import { ChevronDown, Download, Paperclip } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Busy, Retry, useRemote, useUi } from '../../../ui/common'

export function TicketFiles({id, writable}: {id: string; writable: boolean}) {
  const {t} = useUi(), region = useId()
  const [open, setOpen] = useState(false)
  const path = 'tickets/' + id + '/attachments'
  const files = useRemote<{items: {id: string; size: number}[]}>(open ? path : '')
  return <section className="min-w-0 rounded-control border border-border bg-card p-3">
    <Button variant="ghost" size="sm" className="w-full justify-start" aria-controls={region} aria-expanded={open} onClick={() => setOpen(!open)}>
      <Paperclip aria-hidden="true"/>{t('私密附件', 'Private attachments')}
      <ChevronDown aria-hidden="true" className={'ms-auto ' + (open ? 'rotate-180' : '')}/>
    </Button>
    <div id={region} hidden={!open}>
      {open && <div className="mt-2 grid min-w-0 gap-3 border-t border-border pt-3">
        <p className="text-sm leading-relaxed text-muted-foreground">
          {t('只有本工单的用户和有处理权限的客服可下载截图。', 'Only the ticket owner and authorized support staff can download screenshots.')}
        </p>
        {files.error ? <Retry {...files}/> : !files.value ? <Busy/> : files.value.items.length ?
          <ul className="grid gap-2">{files.value.items.map((v, i) => <li key={v.id}>
            <a className="inline-flex items-center gap-2 text-sm font-semibold text-accent-foreground underline-offset-4 hover:underline" href={'/api/' + path + '/' + v.id} download>
              <Download aria-hidden="true" className="size-4"/>{t('下载截图', 'Download screenshot')} {i + 1} · {Math.ceil(v.size / 1024)} KB
            </a>
          </li>)}</ul> : <p className="text-sm text-muted-foreground">{t('暂无附件', 'No attachments yet')}</p>}
        {writable && files.value && (files.value.items.length < 12
          ? <ImageUploader url={'/api/'+path} label={t('添加截图','Add screenshot')} onUpload={()=>files.reload()}/>
          : <p className="text-sm text-muted-foreground">{t('每个工单最多添加 12 张截图。','Each ticket can have up to 12 screenshots.')}</p>)}
      </div>}
    </div>
  </section>
}

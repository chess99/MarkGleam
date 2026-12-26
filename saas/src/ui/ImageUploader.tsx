import { siteFetch } from './common'
import { useState } from 'react'
import { Input } from '../components/ui/input'
import { Alert } from '../components/ui/feedback'
import { fieldLabel, fileStyle } from '../components/blocks/editorial-fields'
import { useUi } from './common'

export function ImageUploader({url,label,onUpload}:{url:string;label:string;onUpload:(file:{id:string;size:number})=>void|Promise<void>}) {
  const {t,en}=useUi(),[busy,setBusy]=useState(false),[error,showError]=useState('')
  return <div className="grid gap-1"><label className={fieldLabel}>{label}
    <span className="text-xs font-normal text-muted-foreground">PNG / JPEG / WebP · 8 MiB</span>
    <Input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} className={fileStyle} onChange={async e=>{
      const file=e.target.files?.[0];e.target.value='';if(!file)return
      showError('');setBusy(true)
      try {
        if(file.size>8*1024*1024)throw Error(t('图片不能超过 8 MiB','Image must not exceed 8 MiB'))
        const res=await siteFetch(url,{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream','Accept-Language':en?'en':'zh-CN'},body:file})
        const data=await res.json();if(!res.ok)throw Error(data.error||t('上传失败','Upload failed'))
        await onUpload(data)
      }catch(err){showError(err instanceof Error?err.message:t('上传失败','Upload failed'))}finally{setBusy(false)}
    }}/></label>{busy&&<span role="status">{t('正在上传…','Uploading…')}</span>}{error&&<Alert tone="danger">{error}</Alert>}</div>
}

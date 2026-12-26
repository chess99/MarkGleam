import { siteFetch } from '../../../ui/common'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Button } from '../../../components/ui/button'
import { useUi } from '../../../ui/common'

const RichAnswer = lazy(() => import('./RichAnswer'))
export function Answer({text}: {text:string}) {
  return <Suspense fallback={<p className="whitespace-pre-wrap">{text}</p>}><RichAnswer text={text}/></Suspense>
}

type Frame = {taskId:string;status:'pending'|'succeeded'|'failed';text:string;model:string;error?:string}
export function StreamTurn({id}: {id:string}) {
  const { t, refresh } = useUi(), reload = useRef(refresh)
  reload.current = refresh
  const [frame,setFrame] = useState<Frame>(), [retry,setRetry] = useState(0), [phase,setPhase] = useState<'live'|'connecting'|'paused'>('connecting')
  useEffect(() => {
    const stop = new AbortController()
    let cursor = '', failures = 0, timer: ReturnType<typeof setTimeout> | undefined
    async function open() {
      let terminal = false
      try {
        const response = await siteFetch('/api/ai/stream', {method:'POST',credentials:'same-origin',cache:'no-store',signal:stop.signal,
          headers:{'content-type':'application/json',accept:'text/event-stream',...(cursor && {'last-event-id':cursor})},body:JSON.stringify({taskId:id})})
        if ([400,401,403,404].includes(response.status)) {setPhase('paused');return}
        if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) throw Error()
        const reader = response.body.getReader(), decoder = new TextDecoder()
        let pending = ''
        try {
          while (!stop.signal.aborted) {
            const {done,value} = await reader.read()
            if (done) break
            pending += decoder.decode(value,{stream:true})
            if (pending.length > 512_000) throw Error()
            for (let end; (end=pending.indexOf('\n\n')) >= 0;) {
              const event = pending.slice(0,end).split('\n')
              pending = pending.slice(end+2)
              if (!event.includes('event: snapshot')) continue
              const value = JSON.parse(event.find(s=>s.startsWith('data: '))?.slice(6) ?? '') as Frame
              if (value.taskId !== id || typeof value.text !== 'string' || value.text.length > 32_000 ||
                 !['pending','succeeded','failed'].includes(value.status)) throw Error()
              if (stop.signal.aborted) return
              cursor = event.find(s=>s.startsWith('id: '))?.slice(4) ?? ''
              failures = 0;setPhase('live');setFrame(value)
              if (value.status !== 'pending') {terminal = true;await reload.current();return}
            }
          }
        } finally { await reader.cancel().catch(()=>{});reader.releaseLock() }
      } catch { if (!stop.signal.aborted) failures++ }
      if (stop.signal.aborted || terminal) return
      if (failures >= 5) {setPhase('paused');return}
      setPhase('connecting')
      timer = setTimeout(() => void open(), Math.min(8000,500 * Math.pow(2,failures)))
    }
    void open()
    return () => { stop.abort(); clearTimeout(timer) }
  },[id,retry])
  return <div className="grid min-w-0 gap-2">
    {frame?.text && (<Answer text={frame.text}/>)}
    {(!frame || frame.status === 'pending') && <small role="status" className="text-muted-foreground">
      {phase === 'paused' ? t('连接已暂停。重新连接只查询本轮，不重复扣费。','Connection paused. Reconnect to this turn without another charge.') :
        phase === 'connecting' ? t('正在连接本轮对话…','Connecting to this turn…') : t('正在生成，积分仍为预占…','Generating. Credits are still reserved…')}
    </small>}
    {phase === 'paused' && <Button variant="outline" onClick={()=>setRetry(r=>r+1)}>{t('重新连接本轮','Reconnect to turn')}</Button>}
    {frame?.status === 'failed' && <p role="status">{t(frame.error ?? '生成失败，预占已释放','Generation failed. Reserved credits released.')}</p>}
  </div>
}

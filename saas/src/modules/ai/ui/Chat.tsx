// Adapted for MarkGleam. See saas/NOTICE.
import { siteFetch } from '../../../ui/common'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from '../../../ui/navigation'
import { ArrowUp, Check, Coins, Feather, History, Lightbulb, MessageSquare, Plus, Trash2 } from 'lucide-react'
import { historySize } from '../../../contracts/pagination'
import type { Task } from './types'
import { Busy, Copy, Modal, Retry, date, useHistoryPage, useRemote, useUi } from '../../../ui/common'
import { Button, buttonVariants } from '../../../components/ui/button'
import { Textarea } from '../../../components/ui/input'
import { Alert, Badge } from '../../../components/ui/feedback'
import { StreamTurn, Answer } from './StreamTurn'
import { Finish, ProviderSelect } from './Creator'

type Thread = { id: string; title: string; total: number; turns: Task[] }

export function Chat() {
  const {
    state: { data, user, sandbox, providers },
    run, refresh,
    t,
    busy,
    login,
  } = useUi('ai.deleteChat')
  const history = useHistoryPage('conversations', t('最近对话', 'Recent chats'))
  const [id, select] = useState('')
  const thread = useRemote<Thread>(user && id ? 'actions/my.conversation' : '', { id, limit: historySize }, data)
  const active = thread.value
  const [past, prepend] = useState<{ thread: Thread; turns: Task[] }>()
  const [loading, load] = useState<{ thread: Thread; offset: number }>()
  const turns = active && past?.thread === active ? past.turns : active?.turns ?? []
  const earlier = useRemote<Thread>(active && loading?.thread === active ? 'actions/my.conversation' : '',
    { id, limit: historySize, offset: loading?.offset }, data)
  const [prompt, set] = useState('')
  const [draftReady, markDraftReady] = useState(false)
  useEffect(() => {
    select(sessionStorage.getItem('chat-id') || '')
    set(sessionStorage.getItem('chat-draft') || '')
    markDraftReady(true)
  }, [])
  const [preferred, model] = useState('')
  const choices = providers?.chatModels ?? []
  const provider = choices.includes(preferred) ? preferred : choices[0]
  type Intent = { key:string; created:number; body:{id?:string; prompt:string; model:string} }
  const [uncertain, setUncertain] = useState<Intent>(), [notice, setNotice] = useState('')
  const intentKey = user && 'tenon-chat-send:' + user.id
  const inFlight = useRef(false)
  useEffect(() => {
    setUncertain(undefined); setNotice('')
    if (!intentKey) return
    const raw = sessionStorage.getItem(intentKey)
    if (!raw) return
    try {
      const item = JSON.parse(raw) as Intent
      if (typeof item.body?.prompt !== 'string' || typeof item.key !== 'string') throw Error()
      if (Date.now()-item.created >= 23*3600_000) {sessionStorage.removeItem(intentKey); setNotice(t('上次发送的核对期限已过。请先查看历史；没有自动重发。','Recovery window expired. Check history first; nothing was resent.'));return}
      setUncertain(item)
    } catch {sessionStorage.removeItem(intentKey)}
  },[intentKey])
  const [remove, showDeleteDialog] = useState(false)
  const [historyOpen, showHistory] = useState(false)
  const messageInput = useRef<HTMLTextAreaElement>(null)
  const [sending, submit] = useState(false)
  const feed = useRef<HTMLDivElement>(null)
  const pending = (user && id && !active) || active?.turns.at(-1)?.status === 'pending'
  const anchor = useRef<number | null>(null)
  const cost = data.costs?.text
  const enabled = !!provider && cost !== undefined && data.balance !== undefined
  const low = user && data.balance !== undefined && cost !== undefined && data.balance < cost
  const choose = (next: string) => {
    sessionStorage.setItem('chat-id', next)
    select(next)
    set('')
    sessionStorage.removeItem('chat-draft')
  }
  useEffect(() => {
    if (thread.error?.status === 404) {
      sessionStorage.removeItem('chat-id')
      select('')
    }
  }, [thread.error])
  useLayoutEffect(() => {
    if (!active || !earlier.value || !feed.current) return
    if (earlier.value.total !== active.total) {
      load(undefined)
      thread.reload()
      return
    }
    anchor.current = feed.current.scrollHeight - feed.current.scrollTop
    prepend({ thread: active, turns: [...earlier.value.turns, ...turns] })
    load(undefined)
  }, [earlier.value])
  useLayoutEffect(() => {
    const el = feed.current
    if (el && active) el.scrollTop = el.scrollHeight - (anchor.current ?? 0)
    anchor.current = null
  }, [active, past, sending])
  async function send() {
    if (!prompt.trim() || busy || pending || sending || low || !enabled) return
    if (!user) {
      sessionStorage.setItem('chat-draft', prompt)
      login('/chat')
      return
    }
    if (uncertain || !provider || !intentKey || inFlight.current) return
    const intent: Intent = {key:crypto.randomUUID(),created:Date.now(),body:{id:active?.id,prompt:prompt.trim(),model:provider}}
    sessionStorage.setItem(intentKey, JSON.stringify(intent)) // 丢失预占回执也沿用原幂等键。
    await reserve(intent)
  }
  async function reserve(intent: Intent) {
    if (!intentKey || inFlight.current) return
    if (Date.now()-intent.created >= 23*3600_000) {
      sessionStorage.removeItem(intentKey);setUncertain(undefined)
      setNotice(t('请先查看历史记录；不会自动重发。','Check history before sending; nothing was resent.'))
      return
    }
    inFlight.current = true;submit(true);setNotice('')
    try {
      const response = await siteFetch('/api/actions/ai.chat', {method:'POST',credentials:'same-origin',headers:{
        'content-type':'application/json','idempotency-key':intent.key},body:JSON.stringify(intent.body)})
      const reply = await response.json()
      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) throw Error()
        setNotice(reply.error || t('消息未受理','Message not accepted'))
        sessionStorage.removeItem(intentKey);setUncertain(undefined);return
      }
      if (typeof reply.id !== 'string' || typeof reply.taskId !== 'string') throw Error()
      choose(reply.id);history.first()
      sessionStorage.removeItem(intentKey);setUncertain(undefined);await refresh()
    } catch {
      // 成功提交也可能丢失响应。用户可以用同一份输入和键取原结果，不能自动再创建一轮。
      if (sessionStorage.getItem(intentKey)) setUncertain(intent)
      else setNotice(t('刷新未完成，可从历史重新打开本轮。','Refresh incomplete. Reopen this turn from history.'))
    } finally {inFlight.current = false;submit(false)}
  }
  const examples = [
    [Lightbulb, t('构思一组旅行海报标题', 'Brainstorm a set of travel poster titles')],
    [Feather, t('为独立书店撰写开业文案', 'Write a launch announcement for an independent bookshop')],
  ] as const
  const historyLabel = t('最近对话', 'Recent chats')
  const pickChat = (next: string) => {
    choose(next)
    showHistory(false)
  }
  const newChat = (
    <Button variant="secondary" disabled={sending} onClick={() => pickChat('')}>
      <Plus aria-hidden="true" />{t('新建对话', 'New chat')}
    </Button>
  )
  const historyList = (
    <div className="grid min-w-0 content-start gap-1.5">
      {history.items.map(c => (
        <Button key={c.id} variant="ghost" disabled={sending} aria-current={c.id === id ? 'true' : undefined}
          className="w-full min-w-0 justify-start gap-2 rounded-control px-2.5 text-left aria-current:bg-accent aria-current:text-accent-foreground"
          onClick={() => pickChat(c.id)}>
          <MessageSquare aria-hidden="true" /><span className="truncate">{c.title}</span>
          {c.id === id && <Check aria-hidden="true" className="ml-auto" />}
        </Button>
      ))}
      {!history.items.length && !history.loading && <p className="px-2 py-3 text-sm text-muted-foreground">{t('还没有对话。', 'No conversations yet.')}</p>}
      <div className="[&_nav]:flex-wrap">{history.pager}</div>
    </div>
  )
  return (
    <main className="grid h-[calc(100dvh-var(--head))] min-h-96 min-w-0 grid-rows-[auto_minmax(0,1fr)] min-[731px]:grid-cols-[clamp(215px,22vw,275px)_minmax(0,1fr)] min-[731px]:grid-rows-1">
      <aside aria-label={historyLabel} className="hidden min-h-0 min-w-0 flex-col gap-5 overflow-y-auto border-r border-border bg-background px-4 py-5 min-[731px]:flex">
        {newChat}
        <h2 className="px-2 text-xs font-semibold text-muted-foreground">{historyLabel}</h2>
        {historyList}
      </aside>
      <div className="flex items-center justify-between gap-2 border-b border-border bg-background p-2.5 min-[731px]:hidden">
        {newChat}
        <Button variant="outline" aria-haspopup="dialog" disabled={sending} onClick={() => showHistory(true)}>
          <History aria-hidden="true" />{historyLabel}
        </Button>
      </div>
      <section aria-labelledby="chat-heading" className="flex min-h-0 min-w-0 flex-col bg-card px-3 pb-3 sm:px-5 sm:pb-5">
        <div className="flex min-h-14 items-center justify-between gap-2 border-b border-border py-2 min-[731px]:min-h-16">
          <h1 id="chat-heading" title={active?.title} className="min-w-0 truncate text-lg font-bold tracking-tight">{active?.title || t('AI 对话', 'AI chat')}</h1>
          {active && (
            <Button variant="ghost" size="icon" disabled={busy || pending}
              title={t('删除对话', 'Delete chat')} onClick={() => showDeleteDialog(true)}>
              <Trash2 aria-hidden="true" />
            </Button>
          )}
        </div>
        <div role="log" aria-label={t('对话记录', 'Messages')} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-1" ref={feed}>
          {active && turns.length < active.total && (
            earlier.error ? <Retry {...earlier} /> :
              <Button variant="outline" size="sm" className="my-2 self-center"
                disabled={loading?.thread === active || sending}
                onClick={() => load({ thread: active, offset: turns.length })}>
                {loading?.thread === active ? <Busy /> : t('加载更早消息', 'Load earlier messages')}
              </Button>
          )}
          {active ? (
            turns.map(turn => (
              <div key={turn.id} className="mx-auto flex w-full max-w-[760px] shrink-0 flex-col items-start gap-4 py-5">
                <div data-slot="user-message" className="max-w-[86%] self-end rounded-2xl rounded-br-sm border border-border bg-muted px-4 py-2.5 leading-relaxed whitespace-pre-wrap">{turn.prompt}</div>
                {turn.status === 'pending' ? (
                  turn.chatModel ? <StreamTurn id={turn.id}/> : sending ? <Busy /> : <Finish task={turn} />
                ) : turn.output ? (
                  <article aria-label={t('AI 回复', 'AI reply')} className="min-w-0">
                    <Answer text={turn.output}/>
                    <div className="mt-2 flex items-center gap-2">
                      <Copy value={turn.output} />
                      <small className="text-xs text-muted-foreground">
                        {turn.chatModel && <>{turn.chatModel} · </>}{date(turn.createdAt)} · {turn.cost} {t('积分', turn.cost === 1 ? 'credit' : 'credits')}
                      </small>
                    </div>
                  </article>
                ) : (
                  <Alert tone="danger">{t(turn.error || '生成失败，积分已释放',
                    turn.error === '等待生成超时' ? 'The turn timed out. Reserved credits were released.' :
                    turn.error === '所选模型已停用' ? 'The selected model is no longer available. Reserved credits were released.' :
                    'Generation did not complete. Reserved credits were released.')}</Alert>
                )}
              </div>
            ))
          ) : thread.error ? <Retry {...thread} /> : user && id ? <Busy /> : (
            <div className="m-auto grid w-full max-w-md shrink-0 justify-items-center gap-3 px-1 py-5">
              <img width="48" height="48" src="/favicon.svg" alt="" />
              <h2 className="mb-2 text-center text-2xl font-bold tracking-tight">{t('从一个想法开始', 'Start with an idea')}</h2>
              {examples.map(([Icon, text]) => (
                <Button key={text} variant="outline" disabled={!draftReady} className="w-full justify-start gap-3 px-4 py-3 text-left"
                  onClick={() => { set(text); messageInput.current?.focus() }}>
                  <Icon aria-hidden="true" className="text-accent-foreground" />{text}
                </Button>
              ))}
            </div>
          )}
        </div>
        <form aria-label={t('发送消息', 'Compose message')} className="mx-auto grid w-full max-w-[760px] shrink-0 gap-2 rounded-card border border-input bg-card p-3 shadow-paper focus-within:border-ring"
          onSubmit={e => { e.preventDefault(); void send() }}>
          {uncertain && <Alert tone="danger">{t('上次发送未收到确认。可用原请求取回结果，不会重复预占。','The last send was not confirmed. Recover it without reserving credits again.')}
            <Button type="button" variant="outline" disabled={sending} onClick={()=>void reserve(uncertain)}>{t('核对上次发送','Recover last send')}</Button></Alert>}
          {notice && <p role="status">{notice}</p>}
          <label className="sr-only" htmlFor="chat-message">{t('消息', 'Message')}</label>
          <Textarea id="chat-message" ref={messageInput} value={prompt} rows={2} maxLength={2000}
            className="min-h-0! resize-none! border-0 px-1 py-1.5 focus-visible:outline-none"
            onChange={e => set(e.target.value)} placeholder={t('输入消息…', 'Message…')} disabled={!draftReady || sending}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              {sandbox ? <Badge>{t('本地演示 · 沙盒', 'Local sandbox')}</Badge> :
                choices.length ? <ProviderSelect label={t('对话模型', 'Chat model')} providers={choices} value={provider} onChange={model} /> :
                  <small className="text-muted-foreground">{t('服务暂未开放', 'Unavailable')}</small>}
              {cost !== undefined && <small className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Coins aria-hidden="true" className="size-3.5" />{cost} {t('积分', cost === 1 ? 'credit' : 'credits')}
              </small>}
            </div>
            {low ? (
              <Link className={buttonVariants({ variant:'outline', size:'sm' })} to="/pricing">{t('充值', 'Get credits')}</Link>
            ) : (
              <Button type="submit" size="icon" className="rounded-full" title={t('发送', 'Send')}
                disabled={!draftReady || busy || pending || sending || !!uncertain || !enabled || !prompt.trim()}>
                {sending ? <Busy /> : <ArrowUp aria-hidden="true" />}
              </Button>
            )}
          </div>
        </form>
      </section>
      {historyOpen && (
        <Modal title={historyLabel} close={() => showHistory(false)}>
          <div>{historyList}</div>
        </Modal>
      )}
      {remove && active && (
        <Modal title={t('删除对话', 'Delete chat')} close={() => showDeleteDialog(false)}>
          <div className="grid gap-5">
            <p className="text-muted-foreground">{t('对话删除后无法恢复。', 'This conversation will be permanently deleted.')}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => showDeleteDialog(false)}>{t('取消', 'Cancel')}</Button>
              <Button variant="destructive" disabled={busy}
                onClick={() => run('ai.deleteChat', { id: active.id }, () => {
                  showDeleteDialog(false)
                  choose('')
                })}>
                {t('确认删除', 'Delete permanently')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </main>
  )
}

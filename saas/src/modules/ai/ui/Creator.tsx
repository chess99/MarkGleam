import { SettingsLayout as Layout } from '../../../ui/SettingsLayout'
import { useState, useEffect, useMemo } from 'react'
import { product } from '../../../product'
import { Link } from '../../../ui/navigation'
import {
  ArrowUpRight,
  Check,
  CircleHelp,
  Coins,
  Download,
  FileText,
  History,
  Image as Picture,
  Maximize,
  Minus,
  Music2,
  Plus,
  Shuffle,
  Sparkles,
  Video,
} from 'lucide-react'
import { Button, buttonVariants } from '../../../components/ui/button'
import { Textarea } from '../../../components/ui/input'
import { Alert } from '../../../components/ui/feedback'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { image, ratios, styles } from '../../../domain/art'
import { posterSamples as names, posterSamplePath } from '../domain/samples'
import type { Task } from './types'
import { useHistoryPage, Busy, Copy, Empty, Modal, Status, stamp, useUi, type State } from '../../../ui/common'

const media = [
  [Picture, '海报', 'Poster', 'image'],
  [FileText, '文案', 'Text', 'text'],
  [Music2, '音乐', 'Music', 'music'],
  [Video, '视频', 'Video', 'video'],
] as const
const samples = {
  text: ['为一场周末山野徒步活动写一段邀请函。', 'Write an invitation for a weekend hike.'],
  music: ['午后的山间漫步，平静而松弛。', 'Calm afternoon in the mountains.'],
  video: ['日落时分，山间的微光。', 'Sunset over the mountains.'],
}
const themes = [
  ['版画', 'Print'],
  ['复古', 'Retro'],
  ['花卉', 'Floral'],
  ['几何', 'Orbit'],
  ['海浪', 'Waves'],
]
const url = (value: string) =>
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(value)))
function thumbnailSet(language: number) {
  return names.map((_, i) => posterSamplePath(i, language))
}
const mediaFrame = 'block min-h-0 max-h-full min-w-0 max-w-full object-contain shadow-paper'
const expandedFrame = 'flex h-[min(62dvh,700px)] min-w-0 items-center justify-center rounded-control bg-muted p-3'
const fieldLabel = 'mb-2 text-sm leading-tight font-semibold text-foreground'
const controlGroup = 'flex flex-wrap items-center gap-2'
const costAction = 'w-full min-h-12 text-base shadow-paper'

export function ProviderSelect({ providers, value, onChange, label }: {
  providers: string[]; value: string | undefined; onChange: (value: string) => void; label?: string
}) {
  const { t } = useUi()
  return <Select value={value ?? null} onValueChange={v => { if (v !== null) onChange(v) }}>
    <SelectTrigger aria-label={label ?? t('生成服务', 'Provider')} className="w-auto max-w-full"><SelectValue /></SelectTrigger>
    <SelectContent>{providers.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
  </Select>
}

type Draft = { kind: Task['kind']; prompt: string; theme: number; ratio: string }
function save(d: Draft) {
  sessionStorage.setItem('draft', JSON.stringify(d))
}
function DownloadLink({ task }: { task: Task }) {
  const { t } = useUi()
  const local = task.output?.startsWith('/api/tasks/') && task.output.includes('/media.')
  const href =
    task.kind === 'text' ? 'data:text/plain;charset=utf-8,' + encodeURIComponent(task.output ?? '') :
      local ? task.output + '?download=1' : '/api/tasks/' + encodeURIComponent(task.id) + '/download'
  return (
    <a
      className={buttonVariants({ variant: 'secondary', size: 'sm' })}
      download={
        product.brand +
        '-' +
        task.id +
        '.' +
        {
          text: 'txt',
          image: local ? 'svg' : task.output?.match(/\.(jpg|webp)$/)?.[1] ?? 'png',
          video: local ? 'svg' : 'mp4',
          music: task.output?.endsWith('.wav') ? 'wav' : 'mp3',
        }[task.kind]
      }
      href={href}
      target="_blank"
      rel="noreferrer"
    >
      <Download />
      {t('下载', 'Download')}
    </a>
  )
}
function Output({ task }: { task: Task }) {
  if (task.kind === 'text')
    return (
      <div className="grid max-h-full min-w-0 gap-2 overflow-auto rounded-card border border-border bg-card p-5 shadow-paper">
        <div className="justify-self-end"><Copy value={task.output ?? ''} /></div>
        <p className="leading-relaxed whitespace-pre-wrap">{task.output}</p>
      </div>
    )
  if (task.kind === 'music') return <audio className="max-w-full" src={task.output} controls preload="none" />
  if (task.kind === 'video' && !task.output?.endsWith('/media.svg')) return <video className={mediaFrame} src={task.output} controls />
  return <img className={mediaFrame} src={task.output} alt={task.prompt} />
}
function mediaProviders(kind: Task['kind'], providers: State['providers']) {
  if (kind === 'text') return providers?.models ?? []
  if (kind === 'image' && providers?.imageProviders) return providers.imageProviders
  return [
    ...(kind === 'image' && providers?.images ? ['openai'] : []),
    ...(providers?.replicate?.includes(kind) ? ['replicate'] : []),
  ]
}

const progressText: Record<string, [string,string]> = {
  dispatching: ['正在向生成服务提交', 'Submitting to the provider'],
  provider_running: ['已提交，等待服务商完成生成', 'Submitted. Waiting for the provider.'],
  checking_status: ['正在查询生成进度', 'Checking provider status'],
  status_network: ['进度查询未连通，将自动重查', 'Could not reach the provider. Will check again.'],
  status_timeout: ['进度查询超时，将自动重查', 'Status check timed out. Will check again.'],
  status_throttled: ['进度查询受限，将稍后重查', 'Status check rate-limited. Will check again.'],
  status_unavailable: ['进度服务暂不可用，将自动重查', 'Status service unavailable. Will check again.'],
  downloading: ['生成已完成，正在下载作品', 'Generated. Downloading your file.'],
  download_timeout: ['作品下载超时，将自动重试下载', 'File download timed out. Will retry the download.'],
  download_throttled: ['作品下载受限，将稍后重试下载', 'File download rate-limited. Will retry the download.'],
  download_unavailable: ['文件服务暂不可用，将自动重试下载', 'File host unavailable. Will retry the download.'],
  storing: ['正在等待文件保存确认', 'Waiting for file storage confirmation'],
  configuration_missing: ['等待站点恢复生成或存储配置', 'Waiting for the site to restore provider or storage settings'],
  storage_unconfirmed: ['未确认文件保存成功，预占已释放', 'File storage was not confirmed. The credit hold was released.'],
  dispatch_unconfirmed: ['未确认提交成功，未再次生成', 'Submission was not confirmed. No new job was sent.'],
  status_invalid: ['无法确认服务商返回的进度', 'The provider status could not be confirmed.'],
  provider_failed: ['服务商未返回可交付的结果', 'The provider did not return a usable result.'],
  download_address: ['服务商返回的文件地址未通过校验', 'The provider returned an invalid file address.'],
  download_unconfirmed: ['文件传输中断，未重新下载', 'File transfer was interrupted and was not retried.'],
  download_rejected: ['文件服务未提供可下载的作品', 'The file host did not provide a downloadable result.'],
  download_oversized: ['文件超出大小限制', 'The file exceeds the size limit.'],
  download_format: ['下载的文件格式不受支持', 'The downloaded file format is unsupported.'],
  download_invalid: ['未能安全下载有效作品', 'A valid file could not be downloaded safely.'],
  timed_out: ['生成已超时，预占已释放', 'The task timed out. The credit hold was released.'],
  cancelled: ['任务已取消', 'Task cancelled'],
}
function TaskFailure({task}: {task: Task}) {
  const {t} = useUi()
  const message = progressText[task.progress ?? '']
  return <>{message ? t(...message) : task.error || t('生成失败', 'Generation failed')}</>
}

export function Finish({ task }: { task: Task }) {
  const {
    run,
    t,
    state: { sandbox, providers },
    busy,
    refresh,
  } = useUi('ai.finish', 'ai/run')
  const { id } = task
  const provider = task.provider || mediaProviders(task.kind, providers)[0]
  const polling = !sandbox && !!task.provider && ['replicate', 'fal', 'kie'].includes(task.provider)
  useEffect(() => {
    if (!polling || busy || task.status !== 'pending') return
    const timer = setTimeout(() => void refresh(), 5000)
    return () => clearTimeout(timer)
  }, [task, polling, busy, refresh])
  return sandbox ? (
    <div className={controlGroup}>
      <Button variant="outline" disabled={busy} onClick={() => run('ai.finish', { taskId: id, success: true })}>
        {t('完成生成', 'Finish')}
      </Button>
      <Button variant="outline" disabled={busy} onClick={() => run('ai.finish', { taskId: id, success: false })}>
        {t('模拟失败', 'Simulate failure')}
      </Button>
    </div>
  ) : (
    <div className={controlGroup}>
      {polling && <small role="status" className="basis-full text-sm text-muted-foreground">{t(...(progressText[task.progress ?? ''] ?? progressText.checking_status))}</small>}
      <Button variant="outline" onClick={refresh}>{t('刷新', 'Refresh')}</Button>
      {!task.provider && <Button variant="outline" disabled={busy || !provider} onClick={() => run('ai/run', { taskId: id, provider })}>
        {t('提交生成', 'Submit to provider')}
      </Button>}
    </div>
  )
}
export function Creator() {
  const {
    en,
    t,
    state: { data, user, sandbox, providers },
    login,
    run,
    busy,
  } = useUi('ai.create')
  const idx = Number(en)
  const thumbnails = useMemo(() => thumbnailSet(idx), [idx])
  const [{ kind, prompt, theme, ratio }, update] = useState<Draft>({
    kind: 'image', prompt: names[0][idx], theme: 0, ratio: ratios[0],
  })
  const [draftReady, markDraftReady] = useState(false)
  useEffect(() => {
    const saved = sessionStorage.getItem('draft')
    if (saved) update(JSON.parse(saved))
    markDraftReady(true)
  }, [])
  const [zoom, setZoom] = useState(1),
    [large, expand] = useState(false),
    [taskId, select] = useState(''),
    [drawing, draw] = useState(false)
  const [debounced, set] = useState(prompt)
  useEffect(() => {
    const timer = setTimeout(() => set(prompt), 280)
    return () => clearTimeout(timer)
  }, [prompt])
  const style = styles[theme] + ':' + ratio
  const preview = useMemo(() => {
    const language = names[theme].indexOf(debounced.trim())
    return ratio === ratios[0] && language >= 0 ? posterSamplePath(theme, language) : url(image(debounced.trim(), style))
  }, [debounced, ratio, style, theme])
  const task = data.tasks?.find((x) => x.id === taskId)
  const poster = kind === 'image'
  const styleControls = poster || (kind === 'video' && !sandbox)
  const choose = (patch: Partial<Draft>) => {
    const draft = { kind, prompt, theme, ratio, ...patch }
    save(draft)
    update(draft)
    select('')
  }
  useEffect(() => {
    const example = poster ? names[theme] : samples[kind]
    if (!taskId && example.includes(prompt) && example[idx] !== prompt) choose({ prompt: example[idx] })
  }, [idx])
  const models = mediaProviders(kind, providers)
  const [preferred, chooseProvider] = useState('')
  const provider = models.includes(preferred) ? preferred : models[0]
  const cost = data.costs?.[kind]
  if (cost === undefined || data.balance === undefined) return <Empty>{t('服务暂未开放', 'Unavailable')}</Empty>
  const enabled = sandbox || Boolean(provider)
  const low = !!user && data.balance < cost
  const generate = async () => {
    if (!user) {
      save({ kind, prompt, theme, ratio })
      login('/create')
      return
    }
    if (matchMedia('(max-width:800px)').matches) {
      window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    }
    draw(true)
    let id: string | undefined
    await run('ai.create', { kind, prompt: prompt.trim(), style: styleControls ? style : undefined }, (result) => {
      id = result.taskId
      select(id!)
    })
    if (id) {
      if (sandbox) await run('ai.finish', { taskId: id, success: true })
      else await run('ai/run', { taskId: id, provider })
    }
    draw(false)
  }
  const label = media.find((m) => m[3] === kind)!
  const Icon = label[0]
  const current = task?.output ? (
    <Output task={task} />
  ) : poster ? (
    <img className={mediaFrame} src={preview} alt={debounced || t('海报预览', 'Poster preview')} />
  ) : (
    <div className="flex max-w-64 flex-col items-center gap-3 rounded-card border border-dashed border-input bg-card/90 px-7 py-6 text-center text-sm text-muted-foreground">
      <Icon aria-hidden="true" className="size-8 text-accent-foreground" />
      {t('生成结果将在此显示', 'Your output will appear here')}
    </div>
  )
  const controls = (
    <>
      {task?.output && <DownloadLink task={task} />}
      <Link className={buttonVariants({ variant: 'outline', size: 'sm', className: 'shadow-paper' })} to="/studio">
        <History />
        {t('作品库', 'Library')}
      </Link>
    </>
  )
  return (
    <main className="grid min-h-[calc(100dvh-var(--head))] min-w-0 grid-cols-1 content-start min-[801px]:grid-cols-[clamp(370px,31vw,470px)_minmax(0,1fr)] min-[801px]:content-stretch">
      <aside aria-labelledby="creator-title" className="flex min-w-0 flex-col gap-5 bg-card px-4 py-5 sm:px-7 min-[801px]:border-r min-[801px]:border-border min-[801px]:py-7" inert={drawing}>
        <h1 id="creator-title" className="text-2xl leading-tight font-bold tracking-tight">{t('AI 创作台', 'AI Studio')}</h1>
        <div role="group" aria-label={t('作品类型', 'Format')} className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1">
          {media.map(([Symbol, zh, english, type]) => (
            <Button variant="ghost" size="sm"
              className="min-w-0 gap-1 px-1 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-paper"
              key={type}
              aria-pressed={kind === type}
              onClick={() => {
                if (type !== kind) {
                  sessionStorage.setItem('prompt-' + kind, prompt)
                  choose({
                    kind: type,
                    prompt:
                      sessionStorage.getItem('prompt-' + type) ??
                      (type === 'image' ? names[theme][idx] : samples[type][idx]),
                  })
                  setZoom(1)
                }
              }}
            >
              <Symbol />
              {t(zh, english)}
            </Button>
          ))}
        </div>
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="prompt" className="font-semibold">{t('创作描述', 'Prompt')}</label>
            {poster && (
              <Button variant="ghost" size="sm"
                className="-mr-2 gap-1 px-2"
                onClick={() => {
                  const i = (theme + 1 + Math.floor(Math.random() * 4)) % 5
                  choose({ theme: i, prompt: names[i][idx] })
                }}
              >
                <Shuffle />
                {t('换个灵感', 'Inspire me')}
              </Button>
            )}
          </div>
          <div className="grid gap-2">
            <Textarea className="max-h-72 leading-relaxed" aria-describedby="prompt-hint" disabled={!draftReady}
              id="prompt"
              maxLength={1000}
              value={prompt}
              onChange={(e) => choose({ prompt: e.target.value })}
              placeholder={t('描述你的创意…', 'Describe your idea…')}
            />
            <div id="prompt-hint" className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
              {poster ? (
                <span className="inline-flex items-center gap-1">
                  <CircleHelp aria-hidden="true" size={13} />
                  {t('首行作为标题，最多 24 字', 'Title on first line (24 chars)')}
                </span>
              ) : (
                <span />
              )}
              <span>{prompt.length} / 1000</span>
            </div>
          </div>
        </div>
        {styleControls && (
          <>
            <fieldset className="min-w-0">
              <legend className={fieldLabel}>{t('视觉风格', 'Style')}</legend>
              <div className="grid grid-cols-5 gap-2.5">
                {themes.map(([zh, english], i) => (
                  <Button variant="ghost" size="sm"
                    className="group relative min-w-0 flex-col gap-2 px-0 py-1 text-xs hover:bg-transparent hover:text-accent-foreground aria-pressed:text-accent-foreground"
                    key={zh}
                    aria-pressed={i === theme}
                    onClick={() =>
                      choose({ theme: i, ...(names.flat().includes(prompt) ? { prompt: names[i][idx] } : {}) })
                    }
                  >
                    <img className="block aspect-[3/4] w-full rounded-md object-cover group-aria-pressed:outline-2 group-aria-pressed:outline-offset-2 group-aria-pressed:outline-ring" alt="" src={thumbnails[i]} />
                    {i === theme && <Check aria-hidden="true" className="absolute top-2 right-1 rounded-full bg-primary p-0.5 text-primary-foreground" />}
                    {t(zh, english)}
                  </Button>
                ))}
              </div>
            </fieldset>
            <fieldset className="min-w-0">
              <legend className={fieldLabel}>{t('画面比例', 'Aspect ratio')}</legend>
              <div className="grid grid-cols-4 gap-2">
                {ratios.map((r) => (
                  <Button variant="outline" size="sm" className="min-h-10 min-w-0 gap-1.5 px-0 tabular-nums aria-pressed:border-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground" key={r} aria-pressed={ratio === r} onClick={() => choose({ ratio: r })}>
                    <i aria-hidden="true" className="inline-block shrink-0 rounded-[3px] border-[1.5px] border-current"
                      style={{
                        aspectRatio: r.replace(':', '/'),
                        ...(r === '3:4' ? { height: 16 } : { width: 17 }),
                      }}
                    />
                    {r}
                  </Button>
                ))}
              </div>
            </fieldset>
          </>
        )}
        {!sandbox && models.length > 1 && (
          <div className="grid gap-2">
            <span className="text-sm font-semibold">{t('生成服务', 'Provider')}</span>
            <ProviderSelect providers={models} value={provider} onChange={chooseProvider} />
          </div>
        )}
        <div className="mt-auto grid gap-2.5 pt-2 text-center">
          {!enabled ? (
            <Button variant="secondary" className={costAction} disabled>
              {t('暂未开放此类型', 'Unavailable for this format')}
            </Button>
          ) : low ? (
            <Link className={buttonVariants({className: costAction})} to="/pricing">
              {t('积分不足，前往充值', 'Get more credits')}
              <ArrowUpRight />
            </Link>
          ) : (
            <Button className={costAction} onClick={generate} disabled={!draftReady || !prompt.trim() || drawing || busy}>
              {drawing ? <Busy /> : <Sparkles />}
              {drawing ? t('生成中…', 'Creating…') : t('生成' + label[1], 'Create ' + label[2].toLowerCase())}
              <span className="ml-1 inline-flex items-center gap-1 border-l border-current/45 pl-3 text-sm tabular-nums">
                <Coins aria-hidden="true" /><span className="sr-only">{t('消耗积分：', 'Credits: ')}</span>
                {cost}
              </span>
            </Button>
          )}
          <small className="text-xs text-muted-foreground">
            {user
              ? t('可用 ' + data.balance + ' 积分', data.balance + ' credits available')
              : (data.signupCredits ?? 0) > 0
                ? t(
                    '注册即送 ' + data.signupCredits + ' 积分',
                    'Get ' + data.signupCredits + ' credits when you sign up',
                  )
                : t('登录后生成', 'Sign in to generate')}
          </small>
        </div>
      </aside>
      <section aria-label={t('作品预览', 'Preview')} className="relative isolate order-first grid h-[clamp(310px,44dvh,500px)] min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-hidden border-b border-border bg-muted bg-[radial-gradient(var(--rule)_1px,transparent_1px)] bg-size-[18px_18px] p-3 min-[801px]:order-none min-[801px]:h-auto min-[801px]:min-h-[calc(100dvh-var(--head))] min-[801px]:border-b-0 min-[801px]:p-6">
        <div className="z-10 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground"><i aria-hidden="true" className="size-1.5 rounded-full bg-success" />
            {task?.output
              ? t('已保存', 'Saved')
              : sandbox
                ? t('本地预览 · 沙盒', 'Local preview · Sandbox')
                : t('预览', 'Preview')}
          </span>
          <div className={controlGroup}>{controls}</div>
        </div>
        <div className="relative min-h-0 min-w-0 overflow-hidden">
          <div aria-busy={drawing} className="absolute inset-0 flex items-center justify-center overflow-hidden p-2 transition-transform motion-reduce:transition-none min-[801px]:p-4" style={{ transform: 'scale(' + zoom + ')' }}>
            {drawing ? (
              <Busy />
            ) : task?.status === 'pending' ? (
              <Finish task={task} />
            ) : task?.status === 'failed' ? (
              <Alert tone="danger"><TaskFailure task={task} /></Alert>
            ) : (
              current
            )}
          </div>
        </div>
        {poster && (
          <div role="group" aria-label={t('预览工具', 'Preview controls')} className="z-10 flex w-fit items-center gap-1 justify-self-center rounded-xl border border-border bg-card p-1 shadow-paper">
            <Button variant="ghost" size="icon"
              title={t('缩小', 'Zoom out')}
              disabled={zoom <= 0.5}
              onClick={() => setZoom(zoom - 0.125)}
            >
              <Minus />
            </Button>
            <Button variant="ghost" size="sm" className="min-w-14 tabular-nums" aria-label={t('适应画布', 'Fit canvas')} title={t('适应画布', 'Fit canvas')} onClick={() => setZoom(1)}>
              {Math.round(zoom * 100)}%
            </Button>
            <Button variant="ghost" size="icon"
              title={t('放大', 'Zoom in')}
              disabled={zoom >= 2}
              onClick={() => setZoom(zoom + 0.125)}
            >
              <Plus />
            </Button>
            <i aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
            <Button variant="ghost" size="icon" title={t('查看大图', 'Expand')} onClick={() => expand(true)}>
              <Maximize />
            </Button>
          </div>
        )}
      </section>
      {large && (
        <Modal wide title={t('作品预览', 'Preview')} close={() => expand(false)}>
          <div className={expandedFrame}>{current}</div>
        </Modal>
      )}
    </main>
  )
}

export function Studio() {
  const { go, t, run, busy } = useUi('ai.deleteWork')
  const [confirmDelete, askDelete] = useState(false)
  const { items: tasks, pager, loading } = useHistoryPage('tasks', t('作品库', 'Library'))
  const [id, set] = useState('')
  const task = tasks.find((x) => x.id === id)
  return (
      <Layout
        title={t('作品库', 'Library')}
        action={
          <Link to="/create" className={buttonVariants()}>
            <Plus />
            {t('新建作品', 'New work')}
          </Link>
        }
      >
        {!tasks.length && !loading ? (
          <Empty>{t('还没有作品，创建一份海报吧。', 'Try making your first poster.')}</Empty>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-4">
            {tasks.map((item) => {
              const [Symbol, zh, english] = media.find((m) => m[3] === item.kind)!
              return (
                <Button variant="outline" key={item.id} className="grid min-w-0 justify-stretch gap-3 rounded-card p-3 text-left hover:border-input hover:bg-card hover:shadow-paper" onClick={() => set(item.id)}>
                  <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-control bg-muted text-muted-foreground">
                    {item.kind === 'image' && item.output ? <img className="h-full w-full object-contain" loading="lazy" src={item.output} alt="" /> : <Symbol size={32} />}
                  </div>
                  <b className="truncate">{item.prompt.split('\n')[0]}</b>
                  <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                    <span>{t(zh, english)}</span>
                    <Status value={item.status} />
                  </div>
                </Button>
              )
            })}
          </div>
        )}
        {pager}
        {task && confirmDelete && <Modal title={t('删除作品？','Delete this work?')} close={()=>askDelete(false)}>
          <p>{t('从作品库删除，不返还已消费积分。已分享的外部存储链接可能仍可访问。','Removes the work from your library without refunding credits. Previously shared storage links may still work.')}</p>
          <Button variant="outline" onClick={()=>askDelete(false)}>{t('取消','Cancel')}</Button>
          <Button disabled={busy} onClick={()=>run('ai.deleteWork',{taskId:task.id},()=>{askDelete(false);set('')})}>{t('删除作品','Delete work')}</Button>
        </Modal>}
        {task && !confirmDelete && (
          <Modal wide close={() => set('')} title={t('作品详情', 'Work details')}>
            <div className="grid min-w-0 gap-4">
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <Status value={task.status} /><time dateTime={new Date(task.createdAt).toISOString()}>{stamp(task.createdAt)}</time>
              </div>
              {task.output && (
                <div className={expandedFrame}>
                  <Output task={task} />
                </div>
              )}
              <p className="whitespace-pre-wrap">{task.prompt}</p>
              {task.status === 'failed' && <Alert tone="danger"><TaskFailure task={task} /></Alert>}
              <div className={controlGroup}>
                {task.status === 'pending' && <Finish task={task} />} {task.output && <DownloadLink task={task} />}
                <Button variant="outline"
                  onClick={() => {
                    save({
                      kind: task.kind,
                      prompt: task.prompt,
                      theme: Math.max(
                        0,
                        styles.findIndex((v) => task.style?.startsWith(v)),
                      ),
                      ratio: ratios.find((r) => task.style?.endsWith(r)) || ratios[0],
                    })
                    go('/create')
                  }}
                >
                  {t('再次编辑', 'Remix')}
                </Button>
                {task.status !== 'pending' && <Button variant="outline" onClick={()=>askDelete(true)}>{t('删除作品','Delete work')}</Button>}
              </div>
            </div>
          </Modal>
        )}
      </Layout>
  )
}

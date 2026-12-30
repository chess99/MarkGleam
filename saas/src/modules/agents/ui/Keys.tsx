import { SettingsLayout as Layout } from '../../../ui/SettingsLayout'
import { useEffect, useRef, useState } from 'react'
import {clientConfig} from '../contracts/mcp-client.mjs'
import { historySize } from '../../../contracts/pagination'
import { paperStyle } from '../../../components/blocks/document-page'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogContent, DialogDescription } from '../../../components/ui/dialog'
import { Alert, Badge } from '../../../components/ui/feedback'
import { Input } from '../../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import type { Agent } from './types'
import { Busy, Pager, Retry, useRemote, Copy, Empty, Send, stamp, useUi, values } from '../../../ui/common'

const heading = 'text-lg leading-snug font-bold tracking-tight'
const field = 'grid gap-1.5 text-sm font-semibold [&_input]:font-normal'

function Connection({client,label}:{client:string;label:string}) {
  const [origin,setOrigin]=useState('')
  useEffect(()=>setOrigin(window.location.origin),[])
  if (!origin) return null
  let snippet=''
  try {snippet=clientConfig(client,origin)} catch {return null}
  return <div className="my-3"><strong>{label}</strong><Copy value={snippet}/><pre className="overflow-auto text-xs">{snippet}</pre></div>
}

export function Keys() {
  const { state, t, en, run, busy, toast, notify } = useUi('agent.create', 'serviceAccount.create', 'agent.revoke', 'serviceAccount.rotate')
  const [page, turn] = useState(0)
  const [status, filter] = useState('')
  const result = useRemote<{ items: Agent[]; total: number }>('actions/my.agents',
    { status: status || undefined, limit: historySize, offset: page * historySize }, state)
  const agents = result.value?.items
  useEffect(() => {
    if (page && agents && !agents.length) turn(page - 1)
  }, [agents, page])
  const operations = useRemote<{ name: string; description: string; approval?: boolean; browserOnly?: boolean }[]>('operations', undefined, state.user?.id)
  const [scopes, selectScopes] = useState<string[]>([])
  const [query, search] = useState('')
  const [token, reveal] = useState('')
  const [service, setService] = useState(false)
  const [rotateTarget, setRotateTarget] = useState<Agent>()
  const serviceAdmin = state.user?.role === 'admin' && state.user.verified
  const serviceScopes = new Set(state.permissions ?? [])
  const choices = operations.value?.filter(op => !op.browserOnly && (!service || serviceScopes.has(op.name)))
  const term = query.trim().toLowerCase()
  const shown = choices?.filter(op => !term || op.name.toLowerCase().includes(term) || op.description?.toLowerCase().includes(term))
  const selected = choices?.filter(op => scopes.includes(op.name)) ?? []
  const [revoking, selectKey] = useState<Agent>()
  const formRef = useRef<HTMLFormElement>(null)
  const revokeTrigger = useRef<HTMLButtonElement | null>(null)
  const filterRef = useRef<HTMLButtonElement>(null)
  const [attempted, setAttempted] = useState(false)
  const filters = [
    {value: '', label: t('全部状态', 'All statuses')},
    {value: 'active', label: t('生效中', 'Active')},
    {value: 'revoked', label: t('已撤销', 'Revoked')},
    {value: 'expired', label: t('已过期', 'Expired')},
  ]
  return (
    <Layout title={t('访问令牌', 'API keys')}>
      <details className={paperStyle+' grid gap-2'}>
        <summary className="cursor-pointer font-semibold">{t('连接开发工具','Connect a coding tool')}</summary>
        <p>{t('在本机设置 TENONBOX_TOKEN，重启编辑器。在对应配置文件合并以下片段；不要复制密钥到文件中。','Set TENONBOX_TOKEN locally and restart the editor. Merge the snippet into its configuration; never save the token in this file.')}</p>
        {(['claude','cursor','codex'] as const).map((client,i)=><Connection key={client} client={client} label={['Claude Code · .mcp.json','Cursor · .cursor/mcp.json','Codex · ~/.codex/config.toml'][i]}/>)}
      </details>
      <form
        ref={formRef} className={paperStyle + ' grid gap-5'}
        onSubmit={e => {
          const form = e.currentTarget, { name, days } = values(e)
          if (busy) return
          if (!selected.length) {
            notify(t('请至少选择一项操作权限。', 'Select at least one permission.'))
            form.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
            return
          }
          void run(service ? 'serviceAccount.create' : 'agent.create', { name, scopes: selected.map(op => op.name), expiresInDays: +days }, r => {
            form.reset()
            selectScopes([])
            search('')
            setService(false)
            filter('')
            turn(0)
            if (r.token) reveal(r.token)
          })
        }}
      >
        <h2 className={heading}>{t('创建访问令牌', 'Create an API key')}</h2>
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
          <label className={field}>{t('令牌名称', 'Token name')}<Input name="name" maxLength={60} required /></label>
          <label className={field}>{t('有效期（天）', 'Valid for (days)')}
            <Input name="days" type="number" min="1" max="365" required defaultValue="90" />
          </label>
        </div>
        {serviceAdmin && <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={service} onChange={e => { setService(e.currentTarget.checked); selectScopes([]); search('') }} className="mt-1 size-4 accent-primary"/>
          <span><strong>{t('服务账户', 'Service account')}</strong><br/>{t('为站点任务签发独立凭据，仅能使用选中的运营权限。轮换不改变账户编号。', 'Separate credentials for a site job. Choose only the operator permissions it needs. Rotation preserves its account ID.')}</span>
        </label>}
        <fieldset className="min-w-0">
          <legend className="mb-1 font-semibold">{t('授权范围', 'Permissions')}</legend>
          <p className="mb-3 text-sm text-muted-foreground">{t('只选择需要的操作。标有「需审批」的请求要经管理员确认。', 'Select only the operations you need. Requests marked “Approval” need admin review.')}</p>
          {!!choices?.length && <div className="mb-2 flex flex-wrap items-center gap-3">
            <Input className="min-w-32 flex-1" type="search" aria-label={t('搜索权限','Search permissions')}
              placeholder={t('搜索权限','Search permissions')} value={query} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} onChange={e => search(e.target.value)} />
            <span role="status" className="text-sm tabular-nums">{t('已选 ' + selected.length + ' 项', selected.length + ' selected')}</span>
            {!!scopes.length && <Button type="button" variant="ghost" size="sm" onClick={() => selectScopes([])}>{t('清空选择','Clear selection')}</Button>}
          </div>}
          {operations.error ? <Retry {...operations} /> : !choices ? <Busy />
            : !choices.length ? <Alert>{t('当前账户没有可用操作。', 'No operations available for this account.')}</Alert>
            : !shown?.length ? <Empty>{t('没有匹配的权限','No matching permissions')}</Empty>
            : <div className="grid max-h-72 gap-1 overflow-y-auto overscroll-contain rounded-control border border-border p-2 sm:grid-cols-2">
              {shown.map(op => (
                <label key={op.name} className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted focus-within:bg-muted has-checked:bg-accent">
                  <input type="checkbox" value={op.name} name="scope" aria-label={op.name} aria-describedby={'scope-' + op.name} checked={scopes.includes(op.name)}
                    onChange={e => selectScopes(e.currentTarget.checked ? [...scopes, op.name] : scopes.filter(s => s !== op.name))}
                    className="size-4 shrink-0 accent-primary" />
                  <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{op.name}
                    <span id={'scope-' + op.name} className="block font-sans text-muted-foreground">
                      {!en && op.description}
                      {op.approval && <Badge>{t('需审批','Approval')}</Badge>}
                    </span>
                  </span>
                </label>
              ))}
            </div>}
          {term && !!selected.length && <p className="mt-2 text-sm [overflow-wrap:anywhere]">{t('已选权限','Selected permissions')} · {selected.map(op => op.name).join(', ')}</p>}
        </fieldset>
        <div><Send operation={service ? 'serviceAccount.create' : 'agent.create'} disabled={!choices?.length}>{t('创建令牌', 'Create key')}</Send></div>
      </form>

      <section className={paperStyle + ' grid gap-4'}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={heading}>{t('我的令牌', 'My keys')}</h2>
          <Select value={status} items={filters} onValueChange={value => {
            if (value !== null) { filter(value); turn(0) }
          }}>
            <SelectTrigger ref={filterRef} className="w-auto min-w-36" aria-label={t('令牌状态', 'Key status')}><SelectValue /></SelectTrigger>
            <SelectContent>{filters.map(item => <SelectItem value={item.value} key={item.value}>{item.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {result.error ? <Retry {...result} /> : !agents ? <Busy />
          : !agents.length && <Empty>{status ? t('没有符合此状态的令牌。', 'No keys with this status.') : t('尚未创建令牌。', 'No keys yet.')}</Empty>}
        {!!agents?.length && <ul className="divide-y divide-border">
          {agents.map(agent => {
            const expired = agent.expiresAt && agent.expiresAt <= Date.now()
            return <li key={agent.id} className="grid gap-2 py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="min-w-0 font-semibold">{agent.name}</h3>
                {!!agent.credentialVersion && <>
                  <Badge>{t('服务账户', 'Service account')} · v{agent.credentialVersion}</Badge>
                  {!agent.revokedAt && !expired && serviceAdmin && <Button size="sm" variant="outline" disabled={busy} onClick={() => { notify(''); setRotateTarget(agent) }}>{t('轮换密钥', 'Rotate credential')}</Button>}
                </>}
                {expired && !agent.revokedAt ? <Badge>{t('已过期', 'Expired')}</Badge> : agent.revokedAt ? <Badge>{t('已撤销', 'Revoked')}</Badge>
                  : <Button size="sm" variant="outline" disabled={busy} onClick={e => {
                    revokeTrigger.current = e.currentTarget
                    setAttempted(false)
                    selectKey(agent)
                  }}>{t('撤销', 'Revoke')}</Button>}
              </div>
              {agent.keyPrefix && <code className="text-xs">{agent.keyPrefix}…</code>}
              <small>{t('最近使用','Last used')}: {agent.lastUsedAt ? stamp(agent.lastUsedAt) : t('暂无记录','Not recorded')}</small>
              {agent.serviceAccountId && <small>{t('服务主体','Service principal')}: {agent.serviceAccountId}</small>}
              {!!agent.expiresAt && <p className="text-xs text-muted-foreground">
                {expired ? t('已过期', 'Expired') : t('有效期至', 'Expires')} {stamp(agent.expiresAt)}
              </p>}
              <p className="font-mono text-xs leading-relaxed text-muted-foreground">{agent.scopes.join(' · ')}</p>
            </li>
          })}
        </ul>}
        <Pager label={t('访问令牌', 'API keys')} page={page} turn={turn}
          more={(page + 1) * historySize < (result.value?.total ?? 0)} loading={!agents && !result.error} />
      </section>
      <Dialog open={!!rotateTarget} onOpenChange={open => { if (!open && !busy) setRotateTarget(undefined) }}>
        <DialogContent title={t('轮换服务账户密钥？','Rotate service credential?')} closeLabel={t('关闭','Close')}>
          <DialogDescription>{rotateTarget?.name} · {t('旧密钥立即失效，待处理的申请会被拒绝。到期日和权限不变。', 'The old credential stops immediately and pending approvals are rejected. Expiry and permissions stay unchanged.')}</DialogDescription>
          {toast && <Alert tone="danger">{toast}</Alert>}
          <div className="flex gap-3"><Button variant="outline" onClick={() => setRotateTarget(undefined)}>{t('取消','Cancel')}</Button>
            <Button disabled={busy || !rotateTarget} onClick={() => {
              if (!rotateTarget) return
              void run('serviceAccount.rotate', {id:rotateTarget.id, credentialVersion:rotateTarget.credentialVersion}, r => {
                setRotateTarget(undefined); if (r.token) reveal(r.token)
              })
            }}>{t('确认轮换','Confirm rotation')}</Button></div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!token} onOpenChange={open => { if (!open) reveal('') }}>
        <DialogContent title={t('令牌仅显示一次', 'Shown only once')} closeLabel={t('关闭', 'Close')}
          finalFocus={() => formRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]')}>
          <DialogDescription className="text-sm text-muted-foreground">{t('请复制并妥善保存令牌。关闭后无法再次查看。', 'Copy and store the key securely. You cannot view it again after closing.')}</DialogDescription>
          <div className="flex min-w-0 items-center gap-2 rounded-control bg-muted p-3">
            <code className="min-w-0 grow break-all font-mono text-sm">{token}</code>
            <Copy value={token} />
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!revoking} onOpenChange={open => { if (!open && !busy) selectKey(undefined) }}>
        <DialogContent title={t('确定撤销令牌？', 'Revoke this key?')} closeLabel={t('关闭', 'Close')}
          finalFocus={() => revokeTrigger.current?.isConnected ? revokeTrigger.current : filterRef.current}>
          <DialogDescription className="text-sm leading-relaxed text-muted-foreground">
            <strong className="text-foreground">{revoking?.name}</strong> · {t('使用此令牌的请求将不再获准。', 'Requests using this key will no longer be authorized.')}
          </DialogDescription>
          {attempted && toast && <Alert tone="danger">{toast}</Alert>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => selectKey(undefined)}>{t('取消', 'Cancel')}</Button>
            <Button variant="destructive" disabled={busy || !revoking} onClick={() => {
              if (!revoking) return
              setAttempted(true)
              void run('agent.revoke', { id: revoking.id }, () => {
                selectKey(undefined)
                notify(t('令牌已撤销', 'Key revoked'))
              })
            }}>{busy && <Busy />}{t('撤销', 'Revoke')}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </Layout>
  )
}

import { siteFetch } from '../../../ui/common'
import { useEffect, useState } from 'react'
import { Link } from '../../../ui/navigation'
import { ArrowUpRight, Play } from 'lucide-react'
import { Busy, Copy, useUi } from '../../../ui/common'

import { Button, buttonVariants } from '../../../components/ui/button'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../../components/ui/select'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../../components/ui/tabs'
import { Alert } from '../../../components/ui/feedback'
import { Textarea } from '../../../components/ui/input'
import { DocumentPage, documentPanel } from '../../../components/blocks/document-page'

type Schema = {
  required: string[]
  properties: Record<string, { type: string; enum?: string[]; minimum?: number }>
}
type Operation = { name: string; description: string; schema: Schema; write: boolean; approval?: boolean; browserOnly?: boolean; outputSchema?: object }

function example(schema: Schema) {
  return JSON.stringify(
    Object.fromEntries(
      schema.required.map((key) => {
        const rule = schema.properties[key]
        return [key, rule.enum?.[0] ?? rule.minimum ?? (rule.type === 'boolean' ? false : '')]
      }),
    ),
    null,
    2,
  )
}
function Shell({ command }: { command: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-2 rounded-control border border-border bg-muted px-3 py-2 text-foreground">
      <pre className="min-w-0 max-h-96 grow overflow-auto py-2 font-mono text-sm leading-relaxed break-all whitespace-pre-wrap">{command}</pre>
      <Copy value={command} />
    </div>
  )
}

function Request({ op }: { op: Operation }) {
  const {
    t,
    origin,
    state: { user },
  } = useUi()
  const [draft, set] = useState(example(op.schema)),
    [sending, busy] = useState(false),
    [response, show] = useState(''),
    [problem, setProblem] = useState(false)
  const endpoint = '/api/actions/' + op.name
  const curl = `curl -X POST "${origin + endpoint}" -H "Authorization: Bearer $TENON_KEY" -H "Content-Type: application/json" -H "X-Preview: true" -d '${draft.replaceAll("'", "'\\''")}'`
  async function preview() {
    show('')
    setProblem(false)
    let body: unknown
    try {
      body = JSON.parse(draft)
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error()
    } catch {
      setProblem(true)
      show(t('请输入有效的 JSON 对象', 'Enter a valid JSON object'))
      return
    }
    busy(true)
    try {
      // 仅对服务器声明的业务操作进行预览，不开放自定义请求地址或请求头。
      if (!/^[a-z][A-Za-z]+\.[A-Za-z]+$/.test(op.name)) throw Error(t('未知操作', 'Unknown operation'))
      const result = await siteFetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Preview': 'true',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      })
      const json = await result.json()
      setProblem(!result.ok)
      show(
        JSON.stringify(
          json,
          (_, v) => (typeof v === 'string' && v.length > 2000 ? v.slice(0, 2000) + '…' : v),
          2,
        ).slice(0, 30000),
      )
    } catch (e) {
      setProblem(true)
      show((e as Error).message)
    } finally {
      busy(false)
    }
  }
  return (
    <div className="grid min-w-0 gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 break-all rounded-md bg-accent px-2.5 py-1.5 font-mono text-accent-foreground">POST {endpoint}</code>
        <Copy value={origin + endpoint} />
      </div>
      <p className="leading-relaxed text-muted-foreground">{op.description}</p>
      {op.browserOnly && <small className="text-sm text-muted-foreground">
        {t('此操作仅限网页登录会话。', 'This operation requires a signed-in browser session.')}
      </small>}
      {!op.browserOnly && op.approval && (
        <small className="text-sm text-muted-foreground">{t('令牌执行此操作时需要审批。', 'API key requests require approval for this operation.')}</small>
      )}
      <details className="rounded-control border border-border p-3 open:[&_summary]:mb-3">
        <summary className="cursor-pointer rounded-sm font-semibold">{t('参数结构', 'Request schema')}</summary>
        <Shell command={JSON.stringify(op.schema, null, 2)} />
      </details>
      {op.outputSchema && <details className="rounded-control border border-border p-3 open:[&_summary]:mb-3">
        <summary className="cursor-pointer rounded-sm font-semibold">{t('返回结构', 'Response schema')}</summary>
        <Shell command={JSON.stringify(op.outputSchema, null, 2)} />
      </details>}
      <label className="grid gap-2 text-sm font-semibold">
        {t('请求体', 'Request body')} · JSON
        <Textarea className="font-mono font-normal"
          rows={5}
          spellCheck={false}
          maxLength={10000}
          value={draft}
          onChange={(e) => {
            set(e.target.value)
            show('')
          }}
        />
      </label>
      {!op.browserOnly && <Shell command={curl} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <small className="text-sm text-muted-foreground">
          {t('预览使用当前账户权限，不会保存更改。', 'Preview uses your session without saving changes.')}
        </small>
        {user ? (
          <Button onClick={preview} disabled={sending}>
            {sending ? <Busy /> : <Play />}
            {t('预览请求', 'Preview request')}
          </Button>
        ) : (
          <Link className={buttonVariants()} to="/sign-in">
            {t('登录后预览', 'Log in to preview')}
          </Link>
        )}
      </div>
      {response && (
        <div role={problem ? 'alert' : 'status'} className="grid gap-2">
          <strong className={problem ? 'text-destructive' : 'text-foreground'}>{problem ? t('预览失败', 'Preview failed') : t('预览结果', 'Preview result')}</strong>
          <Shell command={response} />
        </div>
      )}
    </div>
  )
}
export function ApiExplorer() {
  const {
    origin,
    state: { user },
    t,
  } = useUi()
  const [ops, set] = useState<Operation[]>(),
    [name, choose] = useState('workspace.read'),
    [error, fail] = useState(''),
    [attempt, retry] = useState(0)
  useEffect(() => {
    set(undefined)
    fail('')
    const controller = new AbortController()
    async function load() {
      // 访客只读用户级 OpenAPI，登录后按当前账户的权限筛选。
      const result = await siteFetch(user ? '/api/operations' : '/api/openapi.json', { signal: controller.signal })
      const items = await result.json()
      if (!result.ok) throw Error(items.error || result.statusText)
      if (controller.signal.aborted) return
      if (user) set(items)
      else {
        type Path = {
          post: {
            operationId: string
            summary: string
            'x-browser-only': boolean
            'x-write': boolean
            responses: { '200': { content: { 'application/json': { schema: { anyOf: object[] } } } } }
            'x-role': string
            'x-requires-approval': boolean
            requestBody: { content: { 'application/json': { schema: Schema } } }
          }
        }
        set(
          Object.values(items.paths as Record<string, Path>)
            .map((p) => p.post)
            .filter((p) => p['x-role'] === 'user')
            .map((p) => ({
              name: p.operationId,
              description: p.summary,
              approval: p['x-requires-approval'],
              schema: p.requestBody.content['application/json'].schema,
              write: p['x-write'],
              browserOnly: p['x-browser-only'],
              outputSchema: p.responses['200'].content['application/json'].schema.anyOf[0],
            })),
        )
      }
    }
    void load().catch((e) => {
      if (!controller.signal.aborted) fail(e.message)
    })
    return () => controller.abort()
  }, [user?.id, attempt])
  const selected = ops?.find(o => o.name === name) || ops?.[0]
  const call = JSON.stringify(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'workspace.read', arguments: {} } },
    null,
    2,
  )
  return (
    <DocumentPage
      title={t('API 控制台', 'API console')}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <a className={buttonVariants({variant:'outline'})} href="/api/openapi.json">
            OpenAPI
            <ArrowUpRight />
          </a>
          <Link className={buttonVariants({variant:'secondary'})} to="/settings/api-keys">
            {t('管理令牌', 'Manage keys')}
          </Link>
        </div>
      }
    >
      <Tabs defaultValue="http">
        <TabsList className="w-fit" aria-label={t('接口协议', 'API protocol')}>
          <TabsTrigger value="http">HTTP</TabsTrigger><TabsTrigger value="mcp">MCP</TabsTrigger>
        </TabsList>
        <TabsContent value="http"><section className={documentPanel}>
        {error ? (
          <Alert tone="danger" className="grid justify-items-start gap-3">
            <p>{error}</p>
            <Button variant="outline" size="sm" onClick={() => retry(n => n + 1)}>{t('重试', 'Retry')}</Button>
          </Alert>
        ) : !ops ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Busy />{t('正在加载操作…', 'Loading operations…')}</div>
        ) : selected ? (
          <>
            <div className="grid gap-2">
              <span id="operation-label" className="font-semibold">{t('可用操作', 'Available operations')}</span>
              <Select value={selected.name} onValueChange={value => { if (value) choose(value) }}>
                <SelectTrigger aria-labelledby="operation-label"><SelectValue/></SelectTrigger>
                <SelectContent>{ops.map(op => <SelectItem key={op.name} value={op.name}>{op.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Request key={selected.name} op={selected} />
          </>
        ) : (
          <p className="leading-relaxed text-muted-foreground">{t('通过 OpenAPI 查看操作和参数。', 'See OpenAPI for operations and parameters.')}</p>
        )}
        </section></TabsContent>
        <TabsContent value="mcp"><article className={documentPanel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">MCP</h2>
          <Link to="/help" className="text-accent-foreground hover:underline">
            {t('帮助中心', 'Help center')} →
          </Link>
        </div>
        <p className="leading-relaxed text-muted-foreground">
          {t(
            '在客户端配置 HTTP 端点和 Bearer 令牌。下面的 JSON-RPC 请求需要 workspace.read 权限。',
            'Configure an HTTP endpoint and a Bearer token. This JSON-RPC example requires workspace.read.',
          )}
        </p>
        <a className="text-accent-foreground underline" href="/api/agents/SKILL.md">{t('读取 Agent 操作指南','Read the agent guide')} (SKILL.md)</a>
        <Shell command={origin + '/api/mcp'} />
        <Shell command="node cli/mcp-stdio.mjs" />
        <p className="text-sm text-muted-foreground">{t('stdio 从环境变量 TENONBOX_SITE 与 TENONBOX_TOKEN 读取站点和凭据。', 'For stdio set TENONBOX_SITE and TENONBOX_TOKEN in the process environment.')}</p>
        <Shell command={call} />
        </article></TabsContent>
      </Tabs>
    </DocumentPage>
  )
}

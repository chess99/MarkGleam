import type { PublicSite } from '../contracts/site-presentation.ts'
import type { History } from './db/search.ts'
import type { SearchModule } from './db/search-types.ts'
import type { HistoryKey } from '../domain/query.ts'
import type { Context, DomainState } from '../domain/model.ts'
import type { Order } from '../modules/billing/domain/model.ts'
import type { SQL } from 'drizzle-orm'
import type { Selection } from './db/select.ts'
import type { Repo, UnitOfWork } from './db/repo.ts'
import type { Input, SelectedRecords, Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'
import type { FileStores } from './media-files.ts'

export type HttpContext = {
  store: RelationalDb; env: Settings; req: Request; path: string; url: URL; files: FileStores
  defer?: (job: Promise<void>) => void
}
export type PlatformCommand = (ctx: {
  s: SelectedRecords; user: SelectedRecords['users'][number]; input: Input; env: Settings
  name: string; digest: string; token: string
  permitted: typeof import('./actions.ts').permitted
  decide: (s: SelectedRecords, env: Settings, input: Input, user: SelectedRecords['users'][number]) => unknown
}) => {result:unknown; event?:string; cache?:Input}
export type WalletScope = { task?: string; chat?: string; deleteChat?: boolean; order?: string; batch?: string }
export type WorkspaceView = {
  id: string
  workspace: string
  platform: boolean
  needs(...routes: string[]): boolean
  first<K extends HistoryKey>(key: K): Promise<History[K]>
}

export type ModuleQuery = (request: {
  q: Selection; raw: unknown; userId: string; context: Context
}) => Promise<unknown>

export interface ModuleStore {
  prepareSignup?(q: Selection, ref?: unknown): Promise<void>
  firstAccount?(q: Selection): Promise<void>
  // 即使入口已关闭，也要处理已有账户的未结业务和用户数据。
  closeAccount?(q: Selection, userId: string, workspace: string): Promise<void>
  page?(q: Selection, request: { route?: string; publicOnly: boolean; admin: boolean; summaryOnly: boolean }): Promise<void>
  workspace?(q: Selection, view: WorkspaceView): Promise<void>
  creditHolds?: {
    load(q: Selection, id: string, workspace: string, scope: WalletScope): Promise<SQL | undefined>
    reserved(workspace: string): SQL
    due(repo: Repo, now: number): Promise<string[]>
    release(state: DomainState, now: number): void
  }
  search?: SearchModule
  commands?: Record<string, PlatformCommand>
  name: string
  settlement?(q:Selection, order:Order, workspace:string, renewal:boolean): Promise<void>
  prepare?(q: Selection, name: string, input: Input, actor: string): Promise<void>
  persist?(q: Selection): Promise<void>
  bind?(s: SelectedRecords, unit: UnitOfWork, now: number): void
  summary?: SQL[]
  queries?: Record<string, ModuleQuery>
  /** 文件端点按路径段匹配，POST 先做同源和限流校验，模块再校验身份、归属和正文。 */
  mediaPaths?: readonly string[]
  publicPaths?(store: RelationalDb, site: PublicSite): Promise<string[]>
  route?(ctx: HttpContext): Promise<Response | undefined>
  post?(ctx: HttpContext, input: Input): Promise<Response | undefined>
  hasStorage?(env: Settings): boolean
  hasBucket?(env: Settings): boolean
}

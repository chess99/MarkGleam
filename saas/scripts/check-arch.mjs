import { isBuiltin } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { getTableName } from 'drizzle-orm'
import { getTableConfig as sqliteConfig } from 'drizzle-orm/sqlite-core'
import { getTableConfig as pgConfig } from 'drizzle-orm/pg-core'
import { generateSchema } from './generate-schema.mjs'
import { checkMessages } from './check-messages.mjs'
import { projectModules } from '../src/contracts/project.ts'
import { core, catalog as modules } from '../src/contracts/modules.ts'
import { product, validateProduct } from '../src/product.ts'

const secretPattern = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|(?:sk_live_|sk-proj-|ghp_)[a-zA-Z0-9_-]{20,}/
const read = file => readFileSync(file, 'utf8')
const lineOf = (file, text) => Math.max(1, read(file).split('\n').findIndex(line => line.includes(text)) + 1)
const errors = []
function fail(file, line, message) {
  errors.push(file + ':' + line + ' ' + message)
}

const ignored = new Set(['.git', 'node_modules', 'dist', '.data', '.next', '.tanstack', '.wrangler', '.output', '.output-worker', '.nitro', 'coverage', 'test-results', 'playwright-report'])
const generated = new Set(['src/routeTree.gen.ts'])
const files = new Set()
function walk(dir = '') {
  for (const entry of readdirSync(dir || '.', { withFileTypes: true })) {
    const file = dir ? dir + '/' + entry.name : entry.name
    if (entry.isDirectory() && !ignored.has(entry.name)) walk(file)
    if (entry.isFile() && !generated.has(file)) files.add(file)
  }
}
walk()

validateProduct(product)
const messages = checkMessages()
errors.push(...messages.errors)
const active = Object.keys(modules)
for (const file of files) {
  if (/\.(?:[cm]?[jt]sx?|css|scss|less|html?|svg|mdx?|txt|ya?ml|jsonc?|toml|sql|sh|ps1|py|xml|rst|vue|svelte|pem|key|gitignore|dockerignore|gitattributes)$|(?:^|\/)(?:Dockerfile|LICENSE|NOTICE)$/i.test(file)) {
    const lines = read(file).split('\n')
    for (const [i, line] of lines.entries()) if (secretPattern.test(line)) fail(file, i + 1, '疑似含有私密凭据')
  }
}

const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
const options = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, process.cwd()).options
const local = path => relative('.', path).split(sep).join('/')

function issue(key, reason) {
  const file = 'src/contracts/modules.ts'
  fail(file, lineOf(file, String(key)), reason + ' ' + key)
}

const moduleFolder = path => /^src\/modules\/([^/]+)\//.exec(path)?.[1]
const routePath = route => 'src/routes/{-$locale}.' + route.slice(1).replaceAll('/', '.') + (route === '/blog' ? '.index' : '') + '.tsx'
const routeOwners = new Map()
for (const [name, spec] of Object.entries(modules)) {
  for (const route of spec.routes) routeOwners.set(routePath(route), name)
}
const ownerOf = file => moduleFolder(file) ?? routeOwners.get(file)
const moduleServer = path => /^src\/integrations\/[^/]+\/server\//.test(path) || /^src\/modules\/[^/]+\/(?:platform|providers?|config|store|search|migrations?|schema|server)(?:[./]|$)/.test(path)
const moduleUi = path => /^src\/integrations\/[^/]+\/ui\//.test(path) || /^src\/modules\/[^/]+\/(?:ui\/|.*\.tsx$)/.test(path)
const contract = path => /^src\/(?:modules\/[^/]+\/)?contracts\//.test(path)

const parsed = new Map()
function imports(file) {
  if (parsed.has(file)) return parsed.get(file)
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest)
  const edges = []
  function add(node) {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
    if (!ts.isStringLiteralLike(node)) {
      edges.push({ line, name: '' })
      return
    }
    const name = node.text.startsWith('#') ? node.text : node.text.replace(/[?#].+$/, '')
    const resolved = ts.resolveModuleName(name, resolve(file), options, ts.sys).resolvedModule
    const path = resolved && !resolved.isExternalLibraryImport ? local(resolved.resolvedFileName)
      : name.startsWith('.') ? local(resolve(dirname(file), name)) : name.replace(/^\/(?=src\/|cli\/)/, '')
    edges.push({ line, name, path })
  }
  function visit(node) {
    if (file.endsWith('.tsx') && (
      ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === 'select') ||
      (ts.isCallExpression(node) && ['confirm','window.confirm','globalThis.confirm'].includes(node.expression.getText(source)))
    )) fail(file, source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, '使用 ChoiceField、隐私单选组或 useConfirmation 代替原生 select / confirm')
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) add(node.moduleSpecifier)
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node.argument.literal)
    if (ts.isExternalModuleReference(node)) add(node.expression)
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        ts.isIdentifier(node.expression) && node.expression.text === 'require')) add(node.arguments[0] ?? node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  parsed.set(file, edges)
  return edges
}

const drivers = ['pg', 'better-sqlite3', 'sqlite3', 'postgres', '@libsql/client']
const domain = ['@tanstack/react-router', 'react', 'react-dom']
const nodeOnly = name => name.startsWith('node:') || isBuiltin(name)
const matches = (name, packages) => packages.some(p => name === p || name.startsWith(p + '/'))
for (const file of files) {
  if (!/^src\/.*\.[cm]?[jt]sx?$/.test(file)) continue
  for (const { line, name, path } of imports(file)) {
    if (path) {
      const owner = ownerOf(file), dependency = ownerOf(path)
      if (owner && dependency && dependency !== owner && !modules[owner]?.deps.includes(dependency))
        fail(file, line, owner + ' 未声明对 ' + dependency + ' 的模块依赖 ' + name)
    }
    if (path && matches(path, ['cli'])) fail(file, line, 'src 禁止依赖 CLI ' + name)
    if (contract(file) && (!path || !contract(path)))
      fail(file, line, '契约层只能依赖其他契约 ' + name)
  }
  const ui = /^src\/(ui|components|lib|site)\//.test(file) || moduleUi(file)
  if (!ui && !/^src\/(?:modules\/[^/]+\/)?domain[./]/.test(file)) continue
  const test = /\.test\.ts$/.test(file)
  for (const { line, name, path } of imports(file)) {
    if (!name) fail(file, line, '无法静态确定导入目标')
    else if (moduleServer(path) || matches(path, ['src/platform', 'src/providers']) || matches(name, ['drizzle-orm', ...drivers]) ||
      (nodeOnly(name) && !(test && ['node:assert/strict', 'node:test'].includes(name))) ||
      (!test && /\.test\.ts$/.test(path)) ||
      (!ui && (moduleUi(path) || matches(path, ['src/ui', 'src/components', 'src/lib']) || matches(name, domain))))
      fail(file, line, (ui ? '前端层' : '领域层') + '禁止依赖 ' + name)
  }
}

const visited = new Set()
function trace(file) {
  if (visited.has(file) || !files.has(file)) return
  visited.add(file)
  for (const { line, name, path } of imports(file)) {
    if (!name) fail(file, line, 'Workers 无法静态确定导入目标')
    else if ((nodeOnly(name) && !(file === 'src/platform/db/hyperdrive.ts' && name === 'node:async_hooks')) || (matches(name, drivers) && !(name === 'pg' && ['src/platform/db/runtime.pg.ts','src/platform/db/hyperdrive.ts'].includes(file))) || /^(runtime\.node|local|backup)(\.[cm]?[jt]s)?$/.test(basename(path)))
      fail(file, line, 'Workers 依赖链禁止引入 ' + name)
    else if (files.has(path) && /\.[cm]?[jt]sx?$/.test(path)) trace(path)
    else if (name.startsWith('.') && !files.has(path)) fail(file, line, 'Workers 缺少本地依赖 ' + name)
  }
}
trace('src/platform/runtime.worker.server.ts')
trace('src/platform/worker-cron.ts')
trace('src/platform/db/runtime.ts')

// 加载真实注册表和方言元数据前先完成静态检查，避免执行违规导入。
if (!errors.length) {
  try { generateSchema(process.cwd(), true) }
  catch (error) { fail('src/platform/db/schema.pg.ts',1,error.message) }
  await checkModules()
}
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log('架构检查通过：领域层、前端层、Workers（' + visited.size + ' 个文件）、模块契约、凭据检查')
}

async function checkModules() {
  const { operations } = await import('../src/domain/index.ts')
  const { featureFor } = await import('../src/platform/features.ts')
  const sqlite = await import('../src/platform/db/schema.sqlite.ts')
  const pg = await import('../src/platform/db/schema.pg.ts')

  const owners = { tables: new Map(), operations: new Map(), routes: new Map() }
  for (const [key, spec] of Object.entries({ core, ...modules })) {
    for (const [field, map] of Object.entries(owners)) {
      for (const item of spec[field] ?? []) {
        if (map.has(item)) issue(item, field + ' 重复声明')
        map.set(item, key)
      }
    }
    for (const dep of spec.deps ?? []) if (!Object.hasOwn(modules, dep) || dep === key) issue(key, '无效依赖 ' + dep)
    for (const name of [...spec.operations, ...(spec.platformActions ?? [])]) {
      if ((featureFor(name) ?? 'core') !== key) issue(name, '与 src/platform/features.ts 归属不符')
    }
  }
  function compare(expected, actual, label) {
    const seen = new Set()
    for (const item of actual) {
      if (seen.has(item)) issue(item, label + ' 重复注册')
      if (!expected.has(item)) issue(item, label + ' 未声明')
      seen.add(item)
    }
    for (const item of expected.keys()) if (!seen.has(item)) issue(item, label + ' 无对应实现')
  }
  compare(owners.operations, operations.map(o => o.name), '操作')
  const { moduleStores } = await import('../src/platform/modules.ts')
  const { domainModules } = await import('../src/domain/modules.ts')
  for (const list of [domainModules, moduleStores]) compare(new Set(active), list.map(mod => mod.name), '模块')
  const mediaPaths = new Set()
  for (const mod of moduleStores) {
    for (const prefix of mod.mediaPaths ?? []) {
      if (!mod.route || !/^\/api\/[a-z0-9-]+$/.test(prefix) ||
        /^\/api\/(?:auth|account|admin|actions|identity|payments|session|state|mcp)$/.test(prefix) ||
        mediaPaths.has(prefix)) issue(prefix, '文件入口缺少处理器、格式无效或重复')
      mediaPaths.add(prefix)
    }
    for (const key of Object.keys(mod.search?.history ?? {})) {
      if (owners.operations.get('my.'+key) !== mod.name) issue(key, '个人历史查询归属不符')
    }
    const lookups = [...Object.keys(mod.search?.lists ?? {}), ...Object.keys(mod.search?.reports ?? {})]
    for (const key of lookups) {
      if (owners.operations.get(key) !== mod.name || !operations.some(op => op.name === key && !op.write))
        issue(key, '检索必须对应同一模块的只读操作')
    }
    if (new Set(lookups).size !== lookups.length) issue(mod.name, '检索重复登记')
    if (Object.hasOwn(projectModules, mod.name)) {
      const spec = projectModules[mod.name]
      const matches = name => operations.find(action => action.name === name && owners.operations.get(name) === mod.name)
      for (const {operation} of spec.delegations ?? [])
        if (matches(operation)?.role !== 'admin') issue(operation,'只允许委派本模块的管理操作')
      const handlers = [...Object.keys(mod.search?.lists ?? {}), ...Object.keys(mod.search?.reports ?? {})]
      for (const name of handlers) if (matches(name)?.write !== false || mod.queries?.[name]) issue(name,'查询归属或注册冲突')
      for (const name of spec.lists ?? []) if (!handlers.includes(name) && !mod.queries?.[name]) issue(name,'列表缺少检索实现')
    }
    compare(new Set(modules[mod.name].platformActions ?? []), Object.keys(mod.commands ?? {}), '平台动作')
    for (const name of Object.keys(mod.queries ?? {})) {
      if (owners.operations.get(name) !== mod.name || operations.find(action => action.name === name)?.write !== false)
        issue(name, '查询处理器须属于本模块的只读操作')
    }
  }
  for (const mod of domainModules) {
    for (const op of [...mod.actions, ...mod.queries])
      if (owners.operations.get(op.meta.name) !== mod.name) issue(op.meta.name, '领域模块归属不符')
  }
  function topology(tables, config, dialect) {
    const schema = Object.values(tables).map(config)
    const names = schema.map(t => t.name)
    compare(owners.tables, names, dialect + ' 表')
    const columns = schema.flatMap(t => t.columns.map(c => [t.name, c.name, c.dataType, c.notNull].join('.')))
    const edges = []
    for (const table of schema) {
      const owner = owners.tables.get(table.name)
      for (const fk of table.foreignKeys) {
        const ref = fk.reference()
        const target = getTableName(ref.foreignTable)
        const parent = owners.tables.get(target)
        if (!names.includes(target) || (owner && parent !== 'core' && parent !== owner && !modules[owner]?.deps.includes(parent)))
          issue(table.name, dialect + ' 外键缺少模块依赖，目标表 ' + target)
        edges.push(table.name + '.' + ref.columns.map(c => c.name) + ' -> ' + target + '.' + ref.foreignColumns.map(c => c.name))
      }
    }
    return { names, columns, edges }
  }
  const local = topology(sqlite, sqliteConfig, 'SQLite')
  const remote = topology(pg, pgConfig, 'PostgreSQL')
  compare(new Set(local.names), remote.names, '方言表')
  compare(new Set(local.columns), remote.columns, '方言列')
  compare(new Set(local.edges), remote.edges, '外键')

  const routes = [...owners.routes.keys()]
  for (const path of routes) {
    if (!/^\/[\w-]+(?:\/[\w-]+)*$/.test(path) || /^\/(?:api|_serverFn|zh|admin|sign-in|sign-up|reset-password|verify-email|forgot-password|settings(?:$|\/(?:profile|security|inbox))|docs|privacy|terms|changelog|help)(?:\/|$)/.test(path))
      issue(path, '无效或占用系统入口的模块路由')
    if (!files.has(routePath(path))) issue(path, '缺少所属模块的页面文件')
  }
  if (!errors.length) console.log(active.length + ' 个模块，' + local.names.length + ' 张表，' +
    local.edges.length + ' 条外键，' + operations.length + ' 个操作，' + routes.length + ' 个路由入口，' + messages.checked + ' 条静态提示')
}

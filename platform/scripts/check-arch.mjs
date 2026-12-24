import { spawnSync } from 'node:child_process'
import { isBuiltin } from 'node:module'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { getTableName } from 'drizzle-orm'
import { getTableConfig as sqliteConfig } from 'drizzle-orm/sqlite-core'
import { getTableConfig as pgConfig } from 'drizzle-orm/pg-core'
import { allowed, distribution, retiredFiles, secretPattern } from '../cli/files.mjs'
import { assemble } from '../cli/assemble.mjs'
import { allModules, core, modules, validateModules } from '../cli/modules.mjs'
import { starterFiles } from '../src/contracts/ownership.ts'

const read = file => readFileSync(file, 'utf8')
const lineOf = (file, text) => Math.max(1, read(file).split('\n').findIndex(line => line.includes(text)) + 1)
const errors = []
function fail(file, line, message) {
  errors.push(file + ':' + line + ' ' + message)
}

// 同时检查未入库的源码和已跟踪的文件。生成项目也可在 Git 之外运行。
const ignored = new Set(['.git', 'node_modules', 'dist', '.data', '.next', '.tanstack', '.wrangler', '.output', '.output-worker', '.nitro', 'coverage', 'test-results', 'playwright-report'])
const generated = new Set(['src/routeTree.gen.ts'])
const files = new Set()
function walk(dir = '') {
  for (const entry of readdirSync(dir || '.', { withFileTypes: true })) {
    const file = dir ? dir + '/' + entry.name : entry.name
    if (entry.isDirectory() && file !== 'adapters' && !ignored.has(entry.name)) walk(file)
    if (entry.isFile() && !generated.has(file)) files.add(file)
  }
}
walk()
const listed = new Set(allowed)
const project = files.has('.tenonbox.json') ? JSON.parse(read('.tenonbox.json')) : null
if (files.has('.tenonbox.json') && (project?.format !== 3 || typeof project.version !== 'string' || !project.version ||
    project.framework !== 'start' ||
    !['sqlite', 'pg', 'd1', 'turso'].includes(project.database) || !Array.isArray(project.modules) ||
    !project.files || typeof project.files !== 'object' || Array.isArray(project.files)))
  throw new Error('.tenonbox.json 无效项目清单')
if (!project) {
  for (const name of ['index.html', ...retiredFiles]) {
    if (!listed.has(name) && files.has(name)) fail(name, 1, '发行源仍包含旧入口或退役文件')
  }
  const tracked = spawnSync('git', ['ls-files', '-z'], { encoding: 'utf8', windowsHide: true })
  const sources = new Set([...files, ...(tracked.stdout?.split('\0').filter(file => existsSync(file)) ?? [])])
  for (const file of sources) {
    // 本地可能保留退役目录；已跟踪的退役源码仍由 retiredFiles 检查。
    if (file.startsWith('adapters/')) {
      fail(file, 1, '退役的 adapters 不得重新进入 Git')
      continue
    }
    if (!file.split('/').some(part => ignored.has(part)) && /^(src|scripts|cli|tests|docs|adapters)\//.test(file) &&
        !listed.has(file) && !/(\.tsbuildinfo|\.log|\.DS_Store|\/\.env[^/]*)$/.test(file))
      fail(file, 1, '未登记到 cli/files.mjs')
  }
}
const selected = project?.modules ?? allModules
const features = JSON.parse(read('src/product.json')).features
validateModules(selected)
validateModules(features)
if (features.some(key => !selected.includes(key))) fail('src/product.json', 1, '启用了未安装的模块')
const expectedFiles = new Set(distribution(project?.framework, selected))
if (!project && (allowed.length < 170 || selected.length !== 7))
  fail('cli/files.mjs', 1, '完整发行清单不应少于 170 个文件、7 个模块')
if (project) {
  const untracked = new Set(starterFiles)
  const workflow = '.github/workflows/verify.yml'
  if (files.has(workflow) && read(workflow).includes('adapters/'))
    fail(workflow, 1, '工作流不能引用旧的框架适配器')
  for (const file of allowed) {
    if (!expectedFiles.has(file) && files.has(file)) fail(file, 1, '裁剪后仍有分发文件残留')
    if (expectedFiles.has(file) && !untracked.has(file) && !Object.hasOwn(project.files, file))
      fail('.tenonbox.json', 1, '指纹清单与分发范围不符 ' + file)
  }
  for (const file of Object.keys(project.files)) {
    if (!expectedFiles.has(file) || untracked.has(file)) fail('.tenonbox.json', 1, '多余的文件指纹 ' + file)
    if (!/^[a-f0-9]{64}$/.test(project.files[file])) fail('.tenonbox.json', 1, '无效的文件指纹 ' + file)
  }
}
for (const file of files) {
  if (/\.(?:[cm]?[jt]sx?|css|scss|less|html?|svg|mdx?|txt|ya?ml|jsonc?|toml|sql|sh|ps1|py|xml|rst|vue|svelte|pem|key|gitignore|dockerignore|gitattributes)$|(?:^|\/)(?:Dockerfile|LICENSE|NOTICE)$/i.test(file)) {
    const lines = read(file).split('\n')
    for (const [i, line] of lines.entries()) if (secretPattern.test(line)) fail(file, i + 1, '疑似含有私密凭据')
  }
  if (!listed.has(file) || !/^src\/.*\.tsx?$/.test(file)) continue
  const source = readFileSync(file)
  if (!source.equals(assemble(file, source, selected))) fail(file, 1, '裁剪后仍有模块代码残留')
}
for (const file of expectedFiles) {
  if (!files.has(file)) fail('cli/files.mjs', lineOf('cli/files.mjs', basename(file)), '缺少分发文件 ' + file)
}

const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
const options = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, process.cwd()).options
const local = path => relative('.', path).split(sep).join('/')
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
    const name = node.text.replace(/[?#].+$/, '')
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
    if (path && matches(path, ['cli'])) fail(file, line, 'src 禁止依赖 CLI ' + name)
    if (file.startsWith('src/contracts/') && (!path || !path.startsWith('src/contracts/')))
      fail(file, line, '共享契约禁止外部依赖 ' + name)
  }
  if (!/^src\/(domain|ui|components|lib)\//.test(file)) continue
  const ui = /^src\/(ui|components|lib)\//.test(file)
  const domainTest = !ui && /\.test\.ts$/.test(file)
  for (const { line, name, path } of imports(file)) {
    if (!name) fail(file, line, '无法静态确定导入目标')
    else if (matches(path, ['src/platform', 'src/providers']) || matches(name, ['drizzle-orm', ...drivers]) ||
      (nodeOnly(name) && !(domainTest && ['node:assert/strict', 'node:test'].includes(name))) ||
      (!ui && (matches(path, ['src/ui', 'src/components', 'src/lib']) || matches(name, domain))))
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
if (!errors.length) await checkModules()
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log('架构检查通过：领域层、前端层、Workers（' + visited.size + ' 个文件）、分发清单、凭据检查')
}

async function checkModules() {
  const { operations } = await import('../src/domain/index.ts')
  const { featureFor } = await import('../src/platform/features.ts')
  const sqlite = await import('../src/platform/db/schema.sqlite.ts')
  const pg = await import('../src/platform/db/schema.pg.ts')
  const pkg = JSON.parse(read('package.json'))
  const lock = JSON.parse(read('package-lock.json')).packages
  for (const dep of new Set(Object.values(modules).flatMap(spec => spec.npmDeps))) {
    const present = selected.some(key => modules[key].npmDeps.includes(dep))
    const declares = root => ['dependencies', 'devDependencies'].some(group => Object.hasOwn(root[group] ?? {}, dep))
    if (declares(pkg) !== present || declares(lock['']) !== present || (present && !lock['node_modules/' + dep]))
      fail('package.json', 1, '专属依赖与模块不符 ' + dep)
  }
  const manifest = 'src/contracts/modules.ts'
  const issue = (key, reason) => fail(manifest, lineOf(manifest, key), reason + ' ' + key)
  const owners = { tables: new Map(), operations: new Map(), routes: new Map(), files: new Map() }
  for (const [key, spec] of Object.entries({ core, ...modules })) {
    if (key !== 'core' && !selected.includes(key)) continue
    for (const [field, map] of Object.entries(owners)) {
      for (const item of spec[field] ?? []) {
        if (map.has(item)) issue(item, field + ' 重复声明')
        map.set(item, key)
      }
    }
    for (const dep of spec.deps ?? []) if (!Object.hasOwn(modules, dep) || dep === key) issue(key, '无效依赖 ' + dep)
    for (const file of spec.files ?? []) if (!listed.has(file)) issue(file, '模块文件未登记')
    for (const dep of spec.npmDeps ?? []) if (!['dependencies','devDependencies'].some(k => Object.hasOwn(pkg[k] ?? {}, dep))) issue(dep, '缺少 npm 依赖')
    for (const name of [...spec.operations, ...(spec.platformActions ?? [])]) {
      if ((featureFor(name) ?? 'core') !== key) issue(name, '与 src/platform/features.ts 归属不符')
    }
  }
  function compare(expected, actual, label, extensible) {
    const reserved = extensible && new Set(allModules.flatMap(key => modules[key][extensible]))
    const seen = new Set()
    for (const item of actual) {
      if (seen.has(item)) issue(item, label + ' 重复注册')
      if (!expected.has(item) && (!project || !reserved || reserved.has(item))) issue(item, label + ' 未声明')
      seen.add(item)
    }
    for (const item of expected.keys()) if (!seen.has(item)) issue(item, label + ' 无对应实现')
  }
  compare(owners.operations, operations.map(o => o.name), '操作', 'operations')
  const actions = ts.createSourceFile('actions.ts', read('src/platform/actions.ts'), ts.ScriptTarget.Latest)
  const platform = new Set(allModules.flatMap(key => modules[key].platformActions ?? []))
  const registered = []
  function inspectAction(node) {
    if (ts.isIfStatement(node)) {
      const names = condition => {
        if (ts.isParenthesizedExpression(condition)) return names(condition.expression)
        if (!ts.isBinaryExpression(condition)) return
        const {left, operatorToken, right} = condition
        if (operatorToken.kind === ts.SyntaxKind.BarBarToken) { names(left); names(right); return }
        if (operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && left.getText(actions) === 'name' &&
          ts.isStringLiteral(right) && platform.has(right.text)) registered.push(right.text)
      }
      names(node.expression)
    }
    ts.forEachChild(node, inspectAction)
  }
  inspectAction(actions)
  compare(new Set(selected.flatMap(key => modules[key].platformActions ?? [])), registered, '平台动作')
  function topology(tables, config, dialect) {
    const schema = Object.values(tables).map(config)
    const names = schema.map(t => t.name)
    compare(owners.tables, names, dialect + ' 表', 'tables')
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
  const routeFile = 'src/ui/routes.ts'
  const source = ts.createSourceFile(routeFile, read(routeFile), ts.ScriptTarget.Latest)
  const routes = []
  for (const stmt of source.statements) {
    if (!ts.isVariableStatement(stmt)) continue
    for (const decl of stmt.declarationList.declarations) {
      if (decl.name.getText(source) !== 'sections' || !decl.initializer || !ts.isObjectLiteralExpression(decl.initializer)) continue
      for (const prop of decl.initializer.properties) {
        if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteralLike(prop.name) || !ts.isStringLiteralLike(prop.initializer)) {
          fail(routeFile, source.getLineAndCharacterOfPosition(prop.getStart(source)).line + 1, '路由与模块须显式声明')
          continue
        }
        const path = prop.name.text
        routes.push(path)
        if (owners.routes.has(path) && owners.routes.get(path) !== prop.initializer.text) issue(path, '路由归属不符')
      }
    }
  }
  compare(owners.routes, routes, '路由', 'routes')
  if (!project && (owners.tables.size !== 56 || operations.length !== 103 || routes.length !== 13))
    issue('core', '完整发行源须提供 56 张表、103 个操作、13 个路由入口')
  if (!errors.length) console.log(expectedFiles.size + ' 个分发文件，' + selected.length + ' 个模块，' + local.names.length + ' 张表，' +
    local.edges.length + ' 条外键，' + operations.length + ' 个操作，' + routes.length + ' 个路由入口')
}

import { existsSync, readFileSync, writeFileSync, lstatSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

// 表定义使用统一的 Drizzle 构建器接口。仅切换方言依赖，保持两套驱动的静态类型。
const generated = '// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。\n'

// 从 SQLite 入口递归解析本地导入，保持同一套表定义。
function dialectFiles(root) {
  const sources = new Set(), outputs = new Map()
  const relativePath = path => relative(root, path).split(sep).join('/')
  function validate(file) {
    const path = resolve(root, file)
    const name = relativePath(path)
    if (isAbsolute(name) || !name.startsWith('src/')) throw Error('表定义越出 src 目录 ' + file)
    let current = root
    for (const part of name.split('/')) {
      current = join(current, part)
      const info = lstatSync(current, {throwIfNoEntry:false})
      if (info?.isSymbolicLink() || (info?.isFile() && info.nlink > 1)) throw Error('表定义路径含链接 ' + name)
    }
    return name
  }
  function add(file) {
    const name = validate(file)
    if (sources.size && name === 'src/platform/db/schema.sqlite.ts') throw Error('表定义不得依赖聚合入口 ' + name)
    if (sources.has(name) || name === 'src/platform/db/columns.sqlite.ts') return
    sources.add(name)
    const source = readFileSync(join(root, name), 'utf8')
    const tree = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true)
    if (tree.parseDiagnostics.length) throw Error('表定义语法错误 ' + name)
    const replacements = []
    function specifier(node) {
      if (!node || !ts.isStringLiteralLike(node)) return
      const ref = node.text
      if (!ref.startsWith('.') && !ref.startsWith('@/')) return
      if (!/[./]sqlite(?:\.[jt]s)?$/.test(ref)) return
      const file = ref.startsWith('@/') ? resolve(root,'src',ref.slice(2)) : resolve(root,dirname(name),ref)
      const target = file.replace(/sqlite(?:\.[jt]s)?$/, 'sqlite.ts')
      add(target)
      replacements.push({start:node.getStart(tree)+1,end:node.getEnd()-1, value:ref.replace(/sqlite(?=(?:\.[jt]s)?$)/, 'pg')})
    }
    function visit(node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier(node.moduleSpecifier)
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) specifier(node.argument.literal)
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) specifier(node.arguments[0])
      ts.forEachChild(node, visit)
    }
    visit(tree)
    let pg = source
    for (const change of replacements.reverse()) pg = pg.slice(0,change.start) + change.value + pg.slice(change.end)
    const dest = validate(name.replace(/sqlite\.ts$/, 'pg.ts'))
    const path = join(root,dest)
    if (existsSync(path) && !readFileSync(path,'utf8').startsWith(generated))
      throw Error('拒绝覆盖手写 PostgreSQL 定义 ' + dest)
    outputs.set(dest, generated + pg)
  }
  add('src/platform/db/schema.sqlite.ts')
  add('src/platform/identity/sqlite.ts')
  return outputs
}

export function generateSchema(root, check = false) {
  for (const [target,data] of dialectFiles(root)) {
    const path = join(root, target)
    if (existsSync(path) && readFileSync(path,'utf8') === data) continue
    if (check) throw new Error('方言表定义过期，请运行 npm run db:generate 更新 ' + target)
    writeFileSync(path, data)
  }
}

if (import.meta.main) generateSchema(process.cwd(), process.argv.includes('--check'))

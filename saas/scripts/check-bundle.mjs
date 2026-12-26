import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import { gzipSync } from 'node:zlib'
import ts from 'typescript'

const budgets = {
  Start: [415_000, 140_000],
}

// 只追踪静态依赖。Vite 的动态导入表也含有文件名，直接搜索字符串会误判。
export function checkBundle(name, dir) {
  const assets = readdirSync(join(dir, 'assets'))
  const entries = assets.filter(file => /^index-.*\.js$/.test(file))
  assert.equal(entries.length, 1, name + ' 入口不唯一')
  const entry = 'assets/' + entries[0]
  const chunks = new Map()
  function collect(files) {
    const graph = new Set(files)
    for (const file of graph) {
      if (!chunks.has(file)) {
        const bytes = readFileSync(join(dir, file))
        const source = ts.createSourceFile(file, bytes.toString(), ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
        const imports = source.statements.filter(stmt => ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt))
          .map(stmt => stmt.moduleSpecifier?.text).filter(Boolean)
          .map(path => posix.join(posix.dirname(file), path))
        chunks.set(file, { bytes: bytes.length, gzip: gzipSync(bytes).length, imports })
      }
      for (const dep of chunks.get(file).imports) graph.add(dep)
    }
    return graph
  }
  const initial = collect([entry])
  const sum = (key, graph = initial) => [...graph].reduce((total, file) => total + chunks.get(file)[key], 0)
  const [rawLimit, gzipLimit] = budgets[name]
  const raw = sum('bytes'), gzip = sum('gzip')
  console.log(name + ' 入口及静态依赖 ' + raw + ' B，gzip ' + gzip + ' B')
  assert(raw <= rawLimit && gzip <= gzipLimit, name + ' 超出入口预算 ' + rawLimit + ' / ' + gzipLimit + ' B')
  for (const file of initial) assert.doesNotMatch(file, /\/(Admin|Creator|Chat|Billing|Pricing|Journal|react-markdown)-/)
  return (path, html) => {
    const files = [...html.matchAll(/<(?:script|link)\b[^>]*>/g)]
      .map(([tag]) => tag).filter(tag => tag.startsWith('<script') || tag.includes('rel="modulepreload"'))
      .map(tag => tag.match(/(?:src|href)="\/(assets\/[^"]+\.js)"/)?.[1]).filter(Boolean)
    assert(files.includes(entry), path + ' 缺少入口脚本')
    const graph = collect(files)
    for (const file of graph) {
      assert.doesNotMatch(file, /\/(Admin|Creator|Chat|Billing)-/, path + ' 预载了 ' + file)
      if (path !== '/pricing') assert.doesNotMatch(file, /\/Pricing-/)
      if (path !== '/blog') assert.doesNotMatch(file, /\/(Journal|react-markdown)-/)
    }
    const raw = sum('bytes', graph), gzip = sum('gzip', graph)
    console.log(path + ' 初始脚本 ' + raw + ' B，gzip ' + gzip + ' B · ' + [...graph].join(', '))
    assert(raw <= 445_000 && gzip <= 150_000, path + ' 初始脚本超出预算')
  }
}

if (import.meta.main) checkBundle(process.argv[2] ?? 'Start', process.argv[3] ?? '.output/public')

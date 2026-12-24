import { allModules, modules } from './modules.mjs'

export const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n')

// 共享入口保留普通 TS/TSX。只移除明确标注归属的整行或连续区段，
// 保留选中区段的标记，项目内的 CLI 可以再次离线裁剪。
export function assemble(name, input, selected, context) {
  if (name === '.github/workflows/verify.yml' && context) return workflow(context)
  if (name === 'package.json' || name === 'package-lock.json') {
    const pkg = JSON.parse(input)
    const root = pkg.packages?.[''] ?? pkg
    const removed = []
    const required = new Set(selected.flatMap(key => modules[key].npmDeps))
    for (const dep of new Set(allModules.flatMap(key => modules[key].npmDeps))) {
      if (required.has(dep)) continue
      for (const group of ['dependencies', 'devDependencies']) {
        if (Object.hasOwn(root[group] ?? {}, dep)) {
          delete root[group][dep]
          removed.push(dep)
        }
      }
    }
    if (!removed.length) return input
    if (pkg.packages) pruneLock(pkg.packages, removed)
    return json(pkg)
  }
  if (!/^src\/.*\.tsx?$/.test(name)) return input
  const source = input.toString()
  const stack = []
  const lines = source.split('\n').filter((line, i) => {
    const marker = line.match(/(?:\/\/ |\{\/\* )@(module|only|end)(?: (\w+))?(?: \*\/\})?\r?$/)
    if (!marker) return !stack.includes(false)
    const [, kind, key] = marker
    if (kind === 'end' ? key || !stack.length : !allModules.includes(key))
      throw new Error(name + ':' + (i + 1) + ' 无效模块标记')
    const active = !stack.includes(false)
    if (kind === 'end') { stack.pop(); return active }
    if (kind === 'module') stack.push(selected.includes(key))
    return active && selected.includes(key)
  })
  if (stack.length) throw new Error(name + ' 模块区段未结束')
  return Buffer.from(lines.join('\n'))
}

// npm lockfile v3。沿实际安装位置向上解析，保留共享、开发、可选和 peer 依赖。
function pruneLock(packages, removed) {
  function reachable(seeds, extraRoot = []) {
    const keep = new Set(seeds)
    for (const path of keep) {
      const pkg = packages[path]
      const deps = Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies,
        ...(!path && pkg.devDependencies) })
      if (!path) deps.push(...extraRoot)
      for (const dep of deps) {
        let parent = path
        while (true) {
          const candidate = (parent ? parent + '/' : '') + 'node_modules/' + dep
          if (packages[candidate]) { keep.add(candidate); break }
          if (!parent) break
          parent = parent.slice(0, Math.max(0, parent.lastIndexOf('/node_modules/')))
        }
      }
    }
    return keep
  }
  // npm 可省略可选依赖自身的节点，却仍按锁文件校验它的间接依赖。
  // 只删除可证明由移除模块独占的节点；原锁中无法从根追踪的节点及其依赖保持不变。
  const before = reachable([''], removed)
  const keep = reachable(['', ...Object.keys(packages).filter(path => !before.has(path))])
  for (const path of before) if (!keep.has(path)) delete packages[path]
}

// 从项目清单重新生成，允许以已裁剪的项目作为下一次发行源。
function workflow({ database }) {
  const postgres = database === 'pg' ? `
    services:
      postgres:
        image: postgres:17-alpine
        env:
          POSTGRES_PASSWORD: local-ci-only
          POSTGRES_DB: acceptance
        ports:
          - 5432:5432
        options: >-
          --health-cmd "pg_isready -U postgres -d acceptance"
          --health-interval 5s --health-timeout 3s --health-retries 10` : ''
  const connection = database === 'pg' ? `
        env:
          TEST_POSTGRES_URL: postgresql://postgres:local-ci-only@127.0.0.1:5432/acceptance` : ''
  const worker = database === 'd1' ? `
      - run: npm run build:worker
      - run: npx wrangler deploy --dry-run --config .output-worker/server/wrangler.json --outdir .data/worker` : ''
  return Buffer.from(`name: Verify
on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  verify:
    runs-on: ubuntu-latest${postgres}
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: '22.22.0'
          cache: npm
      - run: npm ci
      - run: npm run check:arch
      - run: npm test${connection}
      - run: npm run build${worker}
      - run: npx playwright install --with-deps chromium
      - run: npm run test:e2e
`)
}

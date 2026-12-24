#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, parse, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { distribution, retiredFiles, secretPattern } from './files.mjs'
import { allModules, modules, selectModules, validateModules } from './modules.mjs'
import { assemble, json } from './assemble.mjs'
import { starterFiles, generatedFiles, fileOwnership } from '../src/contracts/ownership.ts'
import { configuredOrigin } from '../src/contracts/site-origin.ts'
import { providers } from '../src/providers/types.ts'

const presets = {
  minimal: ['/docs', []],
  saas: ['/pricing', ['billing', 'support', 'affiliate', 'agents']],
  studio: ['/', Object.keys(modules)],
  content: ['/blog', ['content', 'showcase', 'billing']],
  api: ['/docs', ['billing', 'agents', 'support']],
  launch: ['/welcome', ['billing', 'support']],
  directory: ['/welcome', ['showcase', 'billing', 'content']],
}
// 仅在首次创建时填入品牌。升级保留项目自己的图标、分享图和 README。
function applyBrand(data, config) {
  const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;')
  const initial = escape(Array.from(config.brand.trim())[0])
  const title = escape([config.brand, config.brandZh].filter(Boolean).join(' '))
  const readme = data.get('README.md').toString()
  data.set('README.md', Buffer.from(readme.replace(
    '<h1 align="center">TenonBox 榫盒</h1>', () => `<h1 align="center">${title}</h1>`,
  )))
  const ink = config.preset === 'directory' ? '#30335c' : '#203a39', paper = '#fff1d7'
  data.set('public/tenon.svg', Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><rect x="1" y="1" width="58" height="58" rx="12" fill="' + ink +
    '"/><text x="30" y="41" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="34" fill="' + paper + '">' + initial + '</text></svg>'))
  data.set('public/social.svg', Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="' + ink +
    '"/><g fill="none" stroke-width="40"><circle cx="930" cy="570" r="238" stroke="#dfae97"/><circle cx="1100" cy="570" r="238" stroke="#96b6ae"/></g>' +
    '<text x="68" y="230" font-family="sans-serif" font-weight="700" font-size="' + Math.min(86, Math.floor(900 / Math.max(9, Array.from(config.brand).length))) +
    '" fill="' + paper + '">' + escape(config.brand) + '</text></svg>'))
}
const localConfig = 'src/product.json'
const manifest = '.tenonbox.json'
const hash = data => data && createHash('sha256').update(data).digest('hex')
const fail = message => { throw new Error(message) }
const stat = file => lstatSync(file, { throwIfNoEntry: false })

function safe(file) {
  const root = parse(file).root
  let current = root
  for (const part of file.slice(root.length).split(sep)) {
    current = join(current, part)
    const info = stat(current)
    if (info?.isSymbolicLink()) fail('路径包含符号链接或目录联接 ' + current)
    if (!info) break
  }
  return file
}

function read(root, name) {
  const path = safe(join(root, name))
  const info = stat(path)
  if (!info) return null
  if (!info.isFile() || info.nlink > 1) fail('仅允许独立常规文件 ' + name)
  return readFileSync(path)
}

function put(root, name, value, before) {
  if (hash(read(root, name)) !== hash(before)) fail('文件在检查后发生变化 ' + name)
  const path = safe(join(root, name))
  mkdirSync(dirname(path), { recursive: true })
  if (before === null) return writeFileSync(path, value, { flag: 'wx' })
  const tmp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, value, { flag: 'wx' })
  try {
    if (hash(read(root, name)) !== hash(before)) fail('文件在检查后发生变化 ' + name)
    renameSync(tmp, path)
  } finally { if (stat(tmp)) unlinkSync(tmp) }
}

function sourceFiles(root, framework, selected) {
  const metadata = read(root, manifest)
  const release = metadata && JSON.parse(metadata)
  if (release?.modules && selected.some(key => !release.modules.includes(key)))
    fail('发行源缺少所选模块，请用 --source 指定完整发行源')
  const data = new Map()
  for (const name of distribution(framework, selected)) {
    const input = read(root, name)
    if (input === null) fail('发行源缺少文件 ' + name)
    if (name === 'wrangler.jsonc') {
      const settings = JSON.parse(input.toString().replace(/^\s*\/\/[^\r\n]*$/gm, ''))
      if (settings.vars || settings.env || !settings.d1_databases?.length) fail('请使用未配置私有变量的正式发行源')
      settings.d1_databases[0].database_id = '00000000-0000-0000-0000-000000000000'
      data.set(name, json(settings))
    } else data.set(name, input)
  }
  if (JSON.parse(data.get('package.json')).name !== 'tenonbox') fail('无法识别发行源')
  // 生成前检查常见的误提交密钥。品牌配置和数据库绑定不从源项目复用。
  for (const [name, content] of data) {
    if (secretPattern.test(content.toString()))
      fail('文件疑似含有私密凭据 ' + name)
  }
  return data
}

function validate(config) {
  if (!config || !Array.isArray(config.features) || !Object.hasOwn(presets, config.preset) ||
    config.features.some(k => !presets.studio[1].includes(k))) fail('产品预设或模块无效')
  if (!config.brand || typeof config.brand !== 'string' || typeof config.brandZh !== 'string') fail('请填写产品品牌')
  if (config.launchCopy !== undefined && (!config.launchCopy || !['title', 'summary'].every(k => {
    const value = config.launchCopy[k]
    return Array.isArray(value) && value.length === 2 && value.every(v => typeof v === 'string' && v.trim() && v.length <= 300)
  }))) fail('首页标题和简介均需提供中文、英文两项，每项最多 300 字符')
  if (config.blocks !== undefined && (!Array.isArray(config.blocks) || config.blocks.some(k => !['story', 'workflow', 'faq'].includes(k)) ||
    new Set(config.blocks).size !== config.blocks.length)) fail('首页区块需从 story、workflow、faq 中选择且不能重复')
  validateModules(config.features)
}

function configure(config, features) {
  const homeModules = { '/': 'ai', '/blog': 'content', '/pricing': 'billing' }
  if (Object.hasOwn(homeModules, config.home) && !features.includes(homeModules[config.home])) config.home = '/docs'
  // 创作台只注册在根路径。沿用其他预设的首页映射会让创作台链接跳回原页面。
  if (!config.features.includes('ai') && features.includes('ai') && ['/docs', '/blog', '/pricing'].includes(config.home))
    config.home = '/'
  config.features = features
  validate(config)
  return config
}

function doctor(root, production) {
  const env = process.env
  const checks = []
  const check = (name, ok, note) => checks.push({ name, ok: !!ok, ...(note && { note }) })
  const [major, minor] = process.versions.node.split('.').map(Number)
  check('Node.js 22.22+ LTS / 24.12+', (major === 22 && minor >= 22) || major > 24 || major === 24 && minor >= 12)
  check('依赖锁文件', read(root, 'package-lock.json'))
  // 工作区可能在上级目录统一安装依赖，按目标项目的 Node 解析路径检查。
  const require = createRequire(join(root, 'package.json'))
  const installed = ['vite', 'nitro', '@tanstack/react-start'].every(name => {
    try { require.resolve(name + '/package.json'); return true } catch { return false }
  })
  check('已安装 Start 构建依赖', installed)
  const config = JSON.parse(read(root, localConfig))
  validate(config)
  check('产品功能依赖', true)
  if (production) {
    check('关闭本地沙盒', env.TENON_SANDBOX !== 'true')
    const origin = configuredOrigin(env)
    check('HTTPS 公开地址 BETTER_AUTH_URL / APP_URL', origin?.startsWith('https://'))
    check('身份签名密钥 BETTER_AUTH_SECRET', (env.BETTER_AUTH_SECRET?.length ?? 0) >= 32,
      '仅检查长度；使用专用高熵密钥，不回显或读取部署平台里的值')
    check('管理员邮箱 ADMIN_EMAIL', /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(env.ADMIN_EMAIL ?? ''))
    const managed = env.TENON_SETTINGS_ENABLED === 'true'
    check('凭据管理开关', [undefined, 'true', 'false'].includes(env.TENON_SETTINGS_ENABLED))
    if (managed) check('凭据主密钥格式', /^[0-9a-f]{64}$/i.test(env.TENON_SETTINGS_KEY ?? ''),
      '未读取数据库或验证主密钥能否解密已有凭据')
    const serviceCheck = (name, ok) => check(name, ok, !ok && managed ? '环境配置不完整，数据库中的凭据尚未验证' : undefined)
    serviceCheck('邮件发送配置', env.RESEND_API_KEY && env.EMAIL_FROM)
    const connection = env.DATABASE_URL || env.TURSO_DATABASE_URL
    if (connection) {
      const url = URL.canParse(connection) ? new URL(connection) : null
      const remoteTurso = url && ['https:', 'libsql:'].includes(url.protocol) && !!url.hostname && !url.username &&
        !url.password && !url.search && !url.hash && ['', '/'].includes(url.pathname) && !!env.TURSO_AUTH_TOKEN
      check('关系数据库连接串', remoteTurso || url && ['postgres:', 'postgresql:'].includes(url.protocol) &&
        url.hostname && url.pathname.length > 1, 'Node 支持 PostgreSQL、Turso HTTPS/libsql 和本机 SQLite 目录')
    } else {
      const cfg = read(root, 'wrangler.jsonc')?.toString() ?? ''
      const id = cfg.match(/"database_id"\s*:\s*"([\da-f-]{36})"/i)?.[1]
      const hyperdrive = cfg.match(/"hyperdrive"\s*:\s*\[\s*(\{[^}]*\})/i)?.[1] ?? ''
      const hyperId = hyperdrive.match(/"id"\s*:\s*"([a-f\d]{32})"/i)?.[1]
      const hasHyperdrive = /"binding"\s*:\s*"HYPERDRIVE"/.test(hyperdrive) && hyperId && !/^0+$/.test(hyperId)
      check('数据库绑定无冲突', !(id && hasHyperdrive))
      check('持久化配置', hasHyperdrive || env.TENON_DATA_DIR && env.TENON_DATA_DIR !== ':memory:' ||
        id && id !== '00000000-0000-0000-0000-000000000000')
    }
    const services = providers(env)
    if (config.features.includes('billing')) {
      check('关闭支付测试模式', env.PAYMENT_TEST_MODE !== 'true')
      serviceCheck('收款与回调凭据', services.payments.length > 0)
    }
    if (config.features.includes('ai')) {
      serviceCheck('模型服务凭据', services.models.length || services.replicate.length || services.imageProviders?.length)
    }
  }
  return { ok: checks.every(v => v.ok), checks }
}

function readManifest(original) {
  const project = original && JSON.parse(original)
  if (![1, 2, 3].includes(project?.format) || !project.files || typeof project.files !== 'object' || Array.isArray(project.files))
    fail('目标项目缺少有效的 .tenonbox.json 指纹清单')
  if (project.format === 3 ? project.framework !== 'start' : !['vite', 'next', 'start', undefined].includes(project.framework))
    fail('项目框架无效')
  return project
}

function inspectProject(root, project, config, distributed) {
  const ownership = { managed: [], generated: [...generatedFiles], starter: [], user: [], modifiedManaged: [], missingManaged: [] }
  for (const name of distributed) {
    const tier = fileOwnership(name, distributed)
    const data = read(root, name)
    if (tier === 'starter') {
      if (data !== null) ownership.starter.push(name)
      continue
    }
    if (tier === 'managed') ownership.managed.push(name)
    if (data === null) ownership.missingManaged.push(name)
    else if (hash(data) !== project.files[name]) ownership.modifiedManaged.push(name)
  }
  const ignored = new Set(['node_modules', '.git', 'dist', '.data', '.next', '.tanstack', '.wrangler', '.output', '.output-worker', '.nitro', 'coverage', 'playwright-report', 'test-results'])
  function walk(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const file = dir ? dir + '/' + entry.name : entry.name
      if (entry.isDirectory() && !ignored.has(entry.name)) walk(file)
      if (entry.isFile() && !['routeTree.gen.ts', 'next-env.d.ts'].includes(entry.name) &&
          fileOwnership(file, distributed) === 'user') ownership.user.push(file)
    }
  }
  walk('')
  const { format, version, framework, database, modules } = project
  return { ok: true, command: 'inspect', root, format, version, framework, database, modules, enabledModules: config.features,
    ownership, upgradeReady: !ownership.missingManaged.length && !ownership.modifiedManaged.length }
}

function verifyProject(root) {
  const issues = []
  const suggestedCommands = ['npm run check:arch', 'npm test', 'npm run build']
  try {
    const project = readManifest(read(root, manifest))
    const { format, version, framework, database, modules, files } = project
    if (format < 3) fail('这是旧版分发清单；请用新发行目录的 CLI 运行 upgrade plan 和 upgrade apply，再执行 verify')
    if (!version || typeof version !== 'string' || framework !== 'start' ||
        !['sqlite', 'pg', 'd1', 'turso'].includes(database)) fail('发行版本、框架或数据库无效')
    validateModules(modules)
    const distributed = new Set(distribution(framework, modules))
    const expected = new Set()
    for (const name of distributed) {
      const starter = fileOwnership(name, distributed) === 'starter'
      if (!starter) expected.add(name)
      if (!starter && read(root, name) === null) issues.push('缺少分发文件 ' + name)
    }
    for (const name of expected) {
      if (typeof files[name] !== 'string' || !/^[a-f0-9]{64}$/.test(files[name])) issues.push('缺少或无效的文件指纹 ' + name)
    }
    for (const name of Object.keys(files)) if (!expected.has(name)) issues.push('多余的文件指纹 ' + name)
    const config = JSON.parse(read(root, localConfig))
    validate(config)
    for (const name of config.features) if (!modules.includes(name)) issues.push('启用了未安装的模块 ' + name)
  } catch (error) {
    issues.push(error instanceof SyntaxError ? '配置文件不是有效 JSON' : error.message)
  }
  return { ok: !issues.length, command: 'upgrade', subcommand: 'verify', root, issues, suggestedCommands }
}

function run(argv) {
  const opts = {}
  const args = []
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (['--json', '--dry-run', '--production'].includes(key)) opts[key] = true
    else if (['--source', '--dir', '--preset', '--framework', '--with', '--without', '--database', '--brand', '--brand-zh', '--blocks'].includes(key)) {
      const value = argv[++i]
      if (!value || value.startsWith('--')) fail('参数缺少值 ' + key)
      opts[key] = value
    } else if (key.startsWith('-') && key !== '--help') fail('未知选项 ' + key)
    else args.push(key)
  }
  const [command, ...values] = args
  if (!command || command === '--help') return {
    ok: true, usage: 'node cli/tenonbox.mjs create <目录> --preset ' + Object.keys(presets).join('|'),
    commands: ['doctor [--production]', 'inspect', 'upgrade check|plan|apply|verify [--source <发行源>] [--dry-run]',
      'enable <功能...>', 'disable <功能...>', 'add <功能...> [--source <发行源>]', 'remove <功能...>', 'check --source <发行源>', 'update --source <发行源> [--dry-run]'],
    options: ['--dir <目标项目>', '--framework start', '--database sqlite|pg|d1|turso', '--with <模块,...>', '--without <模块,...>', '--brand <品牌>', '--brand-zh <中文副名>', '--blocks story,workflow,faq', '--json', '--dry-run'],
  }
  const create = command === 'create'
  if (create && (values.length !== 1 || opts['--dir'])) fail('请提供单一生成目录')
  const root = safe(resolve(create ? values[0] : opts['--dir'] || '.'))
  const upgrade = command === 'upgrade'
  const subcommand = upgrade ? values.shift() : undefined
  if (upgrade && !['check', 'plan', 'apply', 'verify'].includes(subcommand)) fail('请指定 upgrade check、plan、apply 或 verify')
  const dryRun = !!opts['--dry-run'] || command === 'check' || (upgrade && subcommand !== 'apply')
  if (command === 'doctor') return doctor(root, opts['--production'])
  const toggle = ['enable', 'disable'].includes(command)
  const change = toggle || ['add', 'remove'].includes(command)
  if (!change && !['create', 'check', 'update', 'inspect', 'upgrade'].includes(command)) fail('未知命令 ' + command)
  if (!create && ['--preset', '--with', '--without', '--database', '--brand', '--brand-zh', '--blocks'].some(k => opts[k])) fail('预设、模块和数据库选项仅适用于 create')
  if (change && (!values.length || opts['--framework'])) fail('请指定功能名称，模块变更不切换框架')
  if (!create && !change && values.length) fail('请使用 --dir 和 --source 指定路径')
  if (create && stat(root) && readdirSync(root).length) fail('请使用空目录')
  if (subcommand === 'verify') return verifyProject(root)
  const original = read(root, manifest)
  const old = create ? null : readManifest(original)
  const framework = opts['--framework'] || 'start'
  if (framework !== 'start') fail('仅支持 TanStack Start 根工程；旧项目请使用 upgrade plan 检查迁移')
  if (change && old.format < 3) fail('请先用新发行版运行 upgrade plan 和 upgrade apply，再修改模块')
  const database = opts['--database'] || old?.database || 'sqlite'
  if (!['sqlite', 'pg', 'd1', 'turso'].includes(database)) fail('仅支持 sqlite、pg、d1 或 turso')
  const installed = old?.modules ?? allModules
  validateModules(installed)
  const previous = read(root, localConfig)
  // 产品配置丢失时只能从安装清单推断预设，无法还原用户原来的品牌或开关。
  const recover = !create && previous === null && !change && command !== 'inspect'
  const matching = recover && Object.keys(presets).find(key => {
    const features = presets[key][1]
    return features.length === installed.length && features.every(name => installed.includes(name))
  })
  const preset = opts['--preset'] || matching || 'studio'
  if (!Object.hasOwn(presets, preset)) fail('未知产品预设 ' + preset)
  const [home, features] = presets[preset]
  const config = create || recover
    ? { brand: 'TenonBox', brandZh: '榫盒', preset, home, features: create ? features : installed } : JSON.parse(previous)
  if (create) {
    if (opts['--blocks'] && !['launch', 'directory'].includes(preset)) fail('首页区块适用于 launch 或 directory 预设')
    if (opts['--brand']) {
      config.brand = opts['--brand'].trim()
      config.brandZh = ''
    }
    if (opts['--brand-zh']) config.brandZh = opts['--brand-zh'].trim()
    if (config.brand.length > 60 || config.brandZh.length > 60 || /[\u0000-\u001f]/.test(config.brand + config.brandZh)) fail('品牌名称最多 60 个字符，且不得包含控制字符')
    if (preset === 'launch' || preset === 'directory') {
      config.blocks = opts['--blocks'] ? opts['--blocks'].split(',').map(s => s.trim()) :
        preset === 'directory' ? ['workflow', 'story', 'faq'] : ['story', 'workflow', 'faq']
    }
  }
  validate(config)
  if (command === 'inspect') {
    const known = distribution(framework, installed)
    // 只检查旧清单内属于已知发行路径的指纹；禁止把清单里的任意字符串解析成文件路径。
    const inspected = old.format < 3
      ? [...new Set([...known, ...retiredFiles])].filter(name => Object.hasOwn(old.files, name)).concat(starterFiles)
      : known
    return inspectProject(root, { ...old, framework: old.framework ?? 'vite', database, modules: installed }, config, new Set(inspected))
  }
  const split = key => opts[key]?.split(',').map(v => v.trim()) ?? []
  const names = values.flatMap(v => v.split(','))
  const include = create ? split('--with') : ['add', 'enable'].includes(command) ? names : []
  const exclude = create ? split('--without') : ['remove', 'disable'].includes(command) ? names : []
  configure(config, selectModules(config.features, include, exclude))
  const selected = create ? config.features : toggle ? installed : selectModules(installed, include, exclude)
  const missing = config.features.filter(key => !selected.includes(key))
  if (missing.length) fail('缺少模块源码，请先执行 add ' + missing.join(' ') + ' --source <发行源>')
  const targetFiles = distribution(framework, selected)
  const distributed = new Set(targetFiles)
  const removed = installed.filter(k => !selected.includes(k))
  const retainedTables = command === 'remove' ? removed.flatMap(key => modules[key].tables) : []
  const result = { command, root, framework, database, modules: selected, config, retainedTables, dryRun }
  const incomplete = change && command !== 'disable' && targetFiles.some(name =>
    !starterFiles.includes(name) && (command !== 'enable' || name.startsWith('src/')) && !stat(safe(join(root, name)))?.isFile())
  if (toggle || (command === 'add' && !incomplete && selected.length === installed.length)) {
    if (command === 'enable' && incomplete) fail('项目源码不完整，请先执行 add ' + names.join(' ') + ' --source <发行源>')
    if (!dryRun) {
      put(root, localConfig, json(config), previous)
    }
    return { ...result, ok: true, note: '仅更新功能开关，重新构建后生效' }
  }

  const source = safe(resolve(opts['--source'] || fileURLToPath(new URL('..', import.meta.url))))
  const local = command === 'remove'
  if (!local && source === root) fail('请通过 --source 指定包含所需模块的可信发行源')
  const data = local ? new Map(targetFiles.map(name => [name, read(root, name)])) : sourceFiles(source, framework, selected)
  if (local && (incomplete || !old.modules)) fail('移除前请先使用 update --source <发行源> 更新旧版或修复项目')
  if (create && (opts['--brand'] || opts['--brand-zh'])) applyBrand(data, config)
  data.set(localConfig, json(config))
  const version = local ? old.version : JSON.parse(data.get('package.json')).version
  const files = {}
  const plan = { add: [], replace: [], remove: [], preserve: [], starter: [], conflicts: [] }
  const writes = []
  for (const [name, input] of data) {
    const before = name === localConfig ? previous : local ? input : read(root, name)
    if (fileOwnership(name, distributed) === 'starter') {
      if (before === null && !local) {
        plan.add.push(name)
        writes.push([name, input, before])
      } else if (name === localConfig && change) {
        writes.push([name, input, before])
      } else if (before !== null) plan.starter.push(name)
      continue
    }
    const current = hash(before)
    const baseline = old?.files[name]
    const incoming = assemble(name, input, selected, { framework, database })
    const next = hash(incoming)
    // 本地裁剪不得将用户的改动吸收为新的发行基线。
    if (local && current === next) {
      if (baseline) files[name] = baseline
      if (current !== baseline) plan.preserve.push(name)
      continue
    }
    files[name] = next
    if (current === next) continue
    if (!current && (!baseline || command === 'add')) plan.add.push(name)
    else if (current === baseline) plan.replace.push(name)
    else if (!local && baseline === next && current) { plan.preserve.push(name); continue }
    else { plan.conflicts.push(name); continue }
    writes.push([name, incoming, before])
  }
  const obsolete = old?.format < 3 ? retiredFiles.filter(name => Object.hasOwn(old.files, name)) : []
  if (local) obsolete.push(...distribution(framework, installed))
  for (const name of obsolete) {
    if (distributed.has(name) || starterFiles.includes(name)) continue
    const before = read(root, name)
    if (!before) continue
    if (hash(before) !== old.files[name]) { plan.conflicts.push(name); continue }
    plan.remove.push(name)
    writes.push([name, null, before])
  }
  const ok = plan.conflicts.length === 0
  if (!dryRun && ok) {
    for (const [name, incoming, before] of writes) {
      if (incoming) put(root, name, incoming, before)
      else {
        if (hash(read(root, name)) !== hash(before)) fail('文件在检查后发生变化 ' + name)
        unlinkSync(safe(join(root, name)))
      }
    }
    put(root, manifest, json({ format: 3, version, framework, database, modules: selected, files }), original)
  }
  if (upgrade) {
    const summary = { adds: plan.add.length, replacements: plan.replace.length, removals: plan.remove.length,
      preserved: plan.preserve.length, starterUntouched: plan.starter.length, conflicts: plan.conflicts.length }
    const nextAction = !ok ? '合并冲突后重新运行 upgrade plan' : dryRun ? 'upgrade apply' : 'upgrade verify'
    return { ...result, ok, subcommand, fromFramework: old.framework ?? 'vite', fromFormat: old.format, fromVersion: old.version, toVersion: version, plan, summary, nextAction }
  }
  return { ...result, ok, version, plan }
}

// 每个别名独立绑定地址和令牌。不接受从 URL、位置参数或远端响应切换令牌/目标。
async function siteStatus(args) {
  const [cmd, op, alias, ...rest] = args
  if (cmd !== 'site' || op !== 'status' || !/^[a-z][a-z0-9_]{0,31}$/.test(alias ?? '') ||
      !(rest.length === 0 || rest.length === 1 && rest[0] === '--json')) fail('用法: site status <站点别名> [--json]')
  const key = 'TENON_SITE_' + alias.toUpperCase()
  const raw = process.env[key + '_URL'], token = process.env[key + '_TOKEN']
  if (!raw || !token || !URL.canParse(raw)) fail('请设置此站点的 ' + key + '_URL 和 ' + key + '_TOKEN')
  const base = new URL(raw)
  if (base.username || base.password || base.search || base.hash || base.pathname !== '/' ||
      !(base.protocol === 'https:' || base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname)))
    fail('站点须为 HTTPS 源地址（仅本机测试允许 HTTP）')
  let res
  try {
    res = await fetch(new URL('/api/actions/site.health', base), { method: 'POST', redirect: 'error',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(10_000) })
  } catch { fail('无法连接指定站点，未跟随重定向') }
  if (!res.ok) fail('站点状态读取失败（HTTP ' + res.status + '）；请检查站点与 site.health 授权')
  const data = await res.json()
  if (!data || !['ok','attention'].includes(data.status) || !['production','sandbox'].includes(data.mode) ||
      !Number.isSafeInteger(data.checkedAt) || !data.queues || !Array.isArray(data.alerts)) fail('站点响应格式错误')
  const queues = {}
  for (const k of ['notificationPending','notificationFailed','aiPending','aiLateChecks','aiStorageUnconfirmed','aiFailed24h'])
    if (Number.isSafeInteger(data.queues[k]) && data.queues[k] >= 0) queues[k] = data.queues[k]
  if (!('notificationFailed' in queues) || !('notificationPending' in queues)) fail('站点响应缺少通知统计')
  return { ok: true, site: alias, origin: base.origin, mode: data.mode, status: data.status,
    checkedAt: new Date(data.checkedAt).toISOString(), queues, alerts: data.alerts.filter(a => [
      'review_failed_notifications', 'check_ai_timer_and_configuration', 'review_storage_without_resubmitting',
      'review_recent_ai_failures'].includes(a)) }
}

try {
  const args = process.argv.slice(2)
  const result = args[0] === 'site' ? await siteStatus(args) : run(args)
  console.log(JSON.stringify(result, null, process.argv.includes('--json') ? undefined : 2))
  if (!result.ok) process.exitCode = 2
} catch (error) {
  const message = error instanceof SyntaxError ? '配置文件不是有效 JSON' : error.message
  console.log(JSON.stringify({ ok: false, error: message }))
  process.exitCode = 1
}

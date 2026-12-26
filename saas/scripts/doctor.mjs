// Adapted for MarkGleam. See saas/NOTICE.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { configuredOrigin } from '../src/contracts/site-origin.ts'
import { accountMail } from '../src/platform/account-mail.ts'
import { providers } from '../src/providers/index.ts'
import { enabled, product, validateProduct } from '../src/product.ts'

const usage = '用法 npm run doctor -- [--target node|worker] [--production] [--json]'
const require = createRequire(import.meta.url)

function nodeDatabase(env, check) {
  const { DATABASE_URL: primary, TURSO_DATABASE_URL: secondary, TENON_DATA_DIR: directory } = env
  check('数据库地址无冲突', !(primary && secondary && primary !== secondary), 'DATABASE_URL 与 TURSO_DATABASE_URL 只配置一个')
  const connection = primary || secondary
  if (!connection) {
    check('SQLite 持久化目录 TENON_DATA_DIR', directory?.trim() && directory.trim() !== ':memory:', '容器需挂载持久化卷')
    return 'sqlite'
  }
  const url = URL.canParse(connection) ? new URL(connection) : null
  if (url && ['postgres:', 'postgresql:'].includes(url.protocol)) {
    check('PostgreSQL 主库地址', url.hostname && url.pathname.length > 1)
    return 'postgres'
  }
  check('Turso 地址和令牌', url && ['https:', 'libsql:'].includes(url.protocol) && url.hostname &&
    !url.username && !url.password && !url.search && !url.hash && ['', '/'].includes(url.pathname) && env.TURSO_AUTH_TOKEN)
  return 'turso'
}

function workerConfig(production, check) {
  // 读取实际的顶层 JSONC 配置，注释、示例和命名环境里的绑定均不计入。
  const { parseConfigFileTextToJson } = require('typescript')
  const file = 'wrangler.jsonc'
  const { config, error } = parseConfigFileTextToJson(file, readFileSync(file, 'utf8'))
  if (error || !config || typeof config !== 'object' || Array.isArray(config)) throw Error('wrangler.jsonc 格式无效')
  const entries = key => Array.isArray(config[key]) ? config[key] : []
  const db = entries('d1_databases').filter(x => x?.binding === 'DB')
  const pg = entries('hyperdrive').filter(x => x?.binding === 'HYPERDRIVE')
  check('Worker 数据库绑定', db.length + pg.length === 1, '使用一个 DB (D1) 或 HYPERDRIVE (PostgreSQL)')
  if (production && db.length) {
    const id = process.env.MARKGLEAM_D1_ID || db[0].database_id
    check('D1 数据库编号', typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) &&
      !/^0{8}(-0{4}){3}-0{12}$/.test(id), '将全零占位编号换成目标库 ID')
  }
  if (production && pg.length) {
    const id = pg[0].id
    check('Hyperdrive 编号', typeof id === 'string' && /^[a-f0-9]{32}$/i.test(id) && !/^0+$/.test(id), '生产需关闭查询缓存并单独迁移主库')
  }
  check('Worker Node 兼容模式', entries('compatibility_flags').includes('nodejs_compat'))
  check('Worker 定时任务', Array.isArray(config.triggers?.crons) &&
    config.triggers.crons.some(v => typeof v === 'string' && v.trim()), '用于到期清理、通知和任务恢复')
  const bucket = name => entries('r2_buckets').find(x => x?.binding === name)?.bucket_name
  const journal = bucket('JOURNAL_FILES'), tickets = bucket('TICKET_FILES')
  if (journal || tickets) check('公开媒体与私有附件分桶', journal !== tickets, '私有附件桶禁止公开访问')
  const vars = config.vars ?? {}
  if (production) check('敏感值使用 Workers Secrets', !Object.keys(vars).some(key =>
    /(?:SECRET|TOKEN|PASSWORD|PRIVATE_KEY|API_KEY|SETTINGS_KEY|WEBHOOK_URL|DATABASE_URL|BOOTSTRAP_INVITE)$/i.test(key)))
  return {
    vars, database: db.length ? 'd1' : pg.length ? 'hyperdrive' : null,
    email: entries('send_email').some(x => x?.name === 'EMAIL'),
  }
}

function doctor(target, production) {
  const checks = []
  const check = (name, ok, note) => checks.push({ name, ok: !!ok, ...(!ok && note && {note}) })
  const [major, minor] = process.versions.node.split('.').map(Number)
  check('Node.js 22.22+ LTS / 24.12+', major === 22 && minor >= 22 || major > 24 || major === 24 && minor >= 12)
  check('依赖锁文件', existsSync('../package-lock.json'))
  const installed = ['vite', 'nitro', '@tanstack/react-start', 'typescript', ...(target === 'worker' ? ['wrangler'] : [])].every(name => {
    try { require.resolve(name + '/package.json'); return true } catch { return false }
  })
  check('构建依赖', installed, '请先运行 npm ci')
  validateProduct(product)
  check('MarkGleam 单次美元商品', product.lifetime?.id === 'pro-lifetime' &&
    product.paymentChannels?.length === 1 && product.paymentChannels[0] === 'creem' &&
    product.lifetime.cnyPrice === undefined, '核对 pro-lifetime 和 Creem 商品配置')
  check('产品功能依赖', true)
  const worker = target === 'worker' && installed ? workerConfig(production, check) : undefined
  const env = { ...process.env, ...worker?.vars }
  let database = worker?.database
  if (production) {
    if (target === 'node') database = nodeDatabase(env, check)
    check('关闭本地沙盒', env.TENON_SANDBOX === undefined || env.TENON_SANDBOX === 'false')
    check('HTTPS 公开地址 BETTER_AUTH_URL / APP_URL', configuredOrigin(env)?.startsWith('https://'), '配置完整的 HTTPS 源，两个地址须同源')
    check('身份签名密钥 BETTER_AUTH_SECRET', (env.BETTER_AUTH_SECRET?.trim().length ?? 0) >= 32, '使用专用的高熵随机密钥，至少 32 个字符')
    check('管理员邮箱 ADMIN_EMAIL', /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(env.ADMIN_EMAIL ?? ''))
    check('注册策略 TENON_REGISTRATION', [undefined, 'open', 'invite'].includes(env.TENON_REGISTRATION))
    for (const provider of ['GITHUB', 'GOOGLE']) {
      if (env[provider + '_CLIENT_ID'] || env[provider + '_CLIENT_SECRET'])
        check(provider + ' OAuth', env[provider + '_CLIENT_ID'] && env[provider + '_CLIENT_SECRET'], '客户端 ID 和密钥须成对配置')
    }
    const managed = env.TENON_SETTINGS_ENABLED === 'true'
    check('凭据管理开关', [undefined, 'true', 'false'].includes(env.TENON_SETTINGS_ENABLED))
    check('Cloudflare 授权管理开关', [undefined,'true','false'].includes(env.TENON_CLOUDFLARE_ADMIN) &&
      (env.TENON_CLOUDFLARE_ADMIN !== 'true' || managed), '启用 Cloudflare 授权管理需要 TENON_SETTINGS_ENABLED=true')
    if (managed) check('凭据主密钥格式', /^[0-9a-f]{64}$/i.test(env.TENON_SETTINGS_KEY ?? ''), '需要 32 字节的十六进制密钥')
    const serviceCheck = (name, ok, note) => check(name, ok, managed ? '环境配置不完整，数据库中的凭据尚未验证' : note)
    // 只根据绑定声明检查发送配置，不创建可发送邮件的客户端。
    if (worker?.email) env.EMAIL = { send() { throw Error('诊断不发送邮件') } }
    serviceCheck('邮件发送配置', accountMail(env).mode === 'configured', '配置 EMAIL_FROM 和 Resend 或 Cloudflare Email')
    const services = providers(env)
    if (enabled('billing')) {
      check('新订单开关 TENON_SALES_PAUSED', [undefined,'true','false'].includes(env.TENON_SALES_PAUSED))
      check('Creem 正式环境', env.PAYMENT_TEST_MODE === 'false' && !env.CREEM_API_KEY?.startsWith('creem_test_'))
      check('商品报价币种', !services.cnyPrices[product.lifetime.id], '移除人民币报价环境变量')
      serviceCheck('Creem 收款与回调凭据', services.payments.includes('creem') &&
        services.oneTimePlans.includes(product.lifetime.id), '核对 API 密钥、回调密钥和 pro-lifetime 的一次性商品映射')
    }
    if (enabled('ai')) serviceCheck('模型服务凭据', services.models.length || services.replicate.length || services.imageProviders?.length)
  }
  return { ok: checks.every(v => v.ok), target, production, database, checks }
}

try {
  const { values } = parseArgs({ options: {
    target: { type:'string', default:'node' }, production: { type:'boolean' }, json: { type:'boolean' },
  } })
  if (!['node','worker'].includes(values.target)) throw Error(usage)
  const result = doctor(values.target, !!values.production)
  if (values.json) console.log(JSON.stringify(result))
  else {
    console.log(['TenonBox', result.target, result.database, result.production ? '生产配置' : '开发环境'].filter(Boolean).join(' · '))
    for (const {name, ok, note} of result.checks)
      console.log((ok ? '✓ ' : '× ') + name + (note ? '  ' + note : ''))
    if (result.production) console.log('仅核对本地配置。数据库迁移、远端绑定和真实服务需另行验证。')
  }
  if (!result.ok) process.exitCode = 2
} catch (error) {
  const args = error?.code?.startsWith('ERR_PARSE_ARGS') || error.message === usage
  const message = args ? usage : '请检查 src/product.json、src/site/catalog.ts、wrangler.jsonc 和本地依赖'
  console.log(JSON.stringify({ ok: false, error: message }))
  process.exitCode = 1
}

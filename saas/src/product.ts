import { allModules, catalog, validateModules } from './contracts/modules.ts'
import { projectModules, validateProjectDependencies } from './contracts/project.ts'
import { validPlanId, validateInitialCatalog } from './modules/billing/contracts/catalog.ts'
import { defaults, plans } from './site/catalog.ts'
import config from './product.json' with { type: 'json' }

// 仅放入前后端都允许公开的配置。
export type ProductConfig = { brand: string; brandZh: string; supportEmail?: string
  showPoweredBy?: boolean
  /** 可选的单商品买断站。价格只用于首次初始化目录，后续以后台报价为准。 */
  lifetime?: { id: string; name: string; price: number; regular?: number; cnyPrice?: number; cnyRegular?: number }
  paymentChannels?: string[]
  /** 仅向最终用户提供自动化接口的站点才开启。 */
  personalApiKeys?: boolean
  emailOtp?: boolean
  selfServiceDeletion?: boolean
  externalApp?: { home: string[]; pricing: string[]; privacy: string[]; terms: string[] }
  features: string[]
}
export const product: ProductConfig = config
export type Feature = 'ai' | 'billing' | 'redeem' | 'content' | 'showcase' | 'affiliate' | 'support' | 'agents'
export const enabled = (feature: string) => Object.hasOwn(projectModules, feature) || product.features.includes(feature)

export function canUseAgents(user?: {role: string} | null) {
  return enabled('agents') && (user?.role === 'admin' || (product.personalApiKeys === true && user?.role === 'user'))
}

export function visible(path: string) {
  if (product.lifetime && path === '/settings/credits') return false
  const section = path.startsWith('/blog/') ? '/blog' : path
  const owner = Object.keys(catalog).find(key => catalog[key].routes.includes(section))
  return !owner || enabled(owner)
}

export function publicPath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 1024 && /^\/[a-zA-Z0-9_/-]*$/.test(path) &&
    !path.includes('//') && !/^\/(?:zh\/)?(?:api|assets|_|sign-in|sign-up|forgot-password|reset-password|verify-email|admin|settings)(?:\/|$)/i.test(path) &&
    !/^\/(?:zh\/)?_/.test(path)
}

export function validateProduct(config: ProductConfig) {
  validateModules(config.features)
  validateProjectDependencies(projectModules, allModules, config.features)
  if ([config.brand, config.brandZh].some(name => typeof name !== 'string' || name.length > 64 || /[\x00-\x1f\x7f<>]/.test(name)) || !config.brand.trim())
    throw Error('请填写品牌名称，品牌与中文别名各限 64 个字符，使用纯文本')
  for (const field of ['showPoweredBy', 'personalApiKeys', 'emailOtp', 'selfServiceDeletion'] as const) {
    if (config[field] !== undefined && typeof config[field] !== 'boolean') throw Error(field + ' 必须是布尔值')
  }
  if (config.supportEmail !== undefined && (typeof config.supportEmail !== 'string' || config.supportEmail.length > 254 ||
      (config.supportEmail && !/^[^\s@,;<>?&#]+@[^\s@,;<>?&#]+\.[^\s@,;<>?&#]+$/.test(config.supportEmail)))) {
    throw Error('请检查公开联系邮箱 supportEmail')
  }
  if (config.lifetime !== undefined) {
    const item = config.lifetime
    if (!config.features.includes('billing') || !item || !validPlanId(item.id) || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 60 ||
        !Number.isSafeInteger(item.price) || item.price < 1 || item.price > 100_000_000 ||
        item.regular !== undefined && (!Number.isSafeInteger(item.regular) || item.regular < item.price) ||
        item.cnyPrice !== undefined && (!Number.isSafeInteger(item.cnyPrice) || item.cnyPrice < 1 || item.cnyPrice > 100_000_000) ||
        item.cnyRegular !== undefined && (!item.cnyPrice || !Number.isSafeInteger(item.cnyRegular) || item.cnyRegular < item.cnyPrice))
      throw Error('请检查买断商品编号、名称与价格，并启用 billing')
  } else if (config.features.includes('billing')) validateInitialCatalog(plans,defaults)
  const channels = config.paymentChannels
  if (channels !== undefined && (!Array.isArray(channels) || new Set(channels).size !== channels.length ||
      channels.some(name => !['stripe','creem','paypal','alipay','wechat'].includes(name)))) throw Error('收款渠道无效或重复')
  if (config.externalApp !== undefined) {
    for (const key of ['home','pricing','terms','privacy'] as const) {
      const paths = config.externalApp?.[key]
      if (!Array.isArray(paths) || paths.length < 2 || paths.length > 3 || !paths.every(publicPath)) throw Error('外部前台须配置同站的中文和英文路径')
    }
  }
}

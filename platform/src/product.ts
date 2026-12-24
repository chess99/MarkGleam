import config from './product.json' with { type: 'json' }

// 仅放入前后端都允许公开的配置。
type Pair = [string, string]
export const product: { brand: string; brandZh: string; home: string; preset: string; supportEmail?: string
  /** 可选的单商品买断站。价格只用于首次初始化目录，后续以后台报价为准。 */
  lifetime?: { id: string; name: string; price: number; regular?: number }
  paymentChannels?: string[]
  emailOtp?: boolean
  selfServiceDeletion?: boolean
  externalApp?: { home: string[]; pricing: string[]; privacy: string[]; terms: string[] }
  features: string[]; blocks?: string[]; launchTestimonial?: { author: string; quote: string[] }; launchCopy?: { title: string[]; summary: string[] } } = config
export type Feature = 'ai' | 'billing' | 'content' | 'showcase' | 'affiliate' | 'support' | 'agents'
export const enabled = (feature: Feature) => product.features.includes(feature)

export function landingCopy(): { title: Pair; summary: Pair } {
  const directory = product.preset === 'directory' && enabled('showcase')
  if (product.launchCopy && product.launchCopy.title?.length === 2 && product.launchCopy.summary?.length === 2)
    return { title: [product.launchCopy.title[0], product.launchCopy.title[1]], summary: [product.launchCopy.summary[0], product.launchCopy.summary[1]] }
  if (directory) return {
    title: ['发现下一件好作品。', 'Find your next discovery.'],
    summary: ['浏览经编辑审核的独立项目，也为自己的作品找到一席之地。', 'Explore independent projects reviewed by an editor, or submit one of your own.'],
  }
  if (enabled('billing')) return {
    title: ['选合适的方案，按自己的节奏开始。', 'Start with the plan that fits.'],
    summary: ['先看价格和使用期限，再决定是否购买。订单与积分明细都留在你的账户里。', 'See prices and terms before you buy. Your account keeps your orders and credit history together.'],
  }
  return {
    title: ['从你的账户开始。', 'Start with your account.'],
    summary: ['在一个地方管理个人资料、登录方式和通知。', 'Manage your profile, sign-in details and notifications in one place.'],
  }
}

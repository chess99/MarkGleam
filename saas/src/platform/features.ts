import { operationOwners } from '../contracts/modules.ts'
import { enabled } from '../product.ts'
import { providers } from '../providers/index.ts'
import { sandbox, type Settings } from './model.ts'
import { effectivePrices } from '../modules/billing/domain/catalog.ts'
import type { DomainState } from '../domain/index.ts'

export const featureFor = (name: string) => operationOwners.get(name)
export function available(name: string) {
  const feature = featureFor(name)
  return !feature || enabled(feature)
}

// HTML 和会话接口共用公开字段白名单。
export function publicProviders(domain: DomainState, env: Settings) {
  const services = providers(env)
  return {
    ...(enabled('billing') && {
      salesPaused: env.TENON_SALES_PAUSED === 'true',
      cnyPrices: sandbox(env) ? {} : effectivePrices(domain,services.cnyPrices),
      creemOneTimePlans: services.payments.includes('creem') ? services.oneTimePlans : [],
      creemAutoPlans: services.payments.includes('creem') ? services.recurringPlans : [],
      stripeAuto: services.stripeAuto,
      payments: services.payments,
    }),
    ...(enabled('ai') && {
      chatModels: sandbox(env) ? ['sandbox:local'] : services.chatModels,
      imageProviders:services.imageProviders, replicate:services.replicate,
      models:services.models, images:services.images,
    }),
  }
}

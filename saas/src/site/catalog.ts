import type { Plan } from '../modules/billing/domain/model.ts'

// 买断商品只在 product.json 声明，不初始化积分套餐。
export const plans: Omit<Plan, 'enabled'>[] = []
export const defaults = { signupCredits: 0, signupDays: 30 }

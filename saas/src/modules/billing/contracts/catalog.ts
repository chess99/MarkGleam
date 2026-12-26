// 新站默认商品和后台改价使用同一套编号规则，避免建站后无法编辑或与投稿订单冲突。
export function validPlanId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 32 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value) &&
    value !== 'submission' && !Object.hasOwn(Object.prototype, value)
}

type Seed = { id:string; name:string; price:number; credits:number; interval:string; cnyPrice?:number }
const integer = (n:number, min:number, max:number) => Number.isSafeInteger(n) && n >= min && n <= max

export function validateInitialCatalog(plans: readonly Seed[], defaults:{signupCredits:number;signupDays:number}) {
  if (!integer(defaults.signupCredits,0,1_000_000) || !integer(defaults.signupDays,1,3650))
    throw Error('请检查 src/site/catalog.ts 中的注册赠点和有效天数')
  const ids = new Set<string>()
  for (const item of plans) {
    if (!validPlanId(item.id) || ids.has(item.id)) throw Error('初始商品编号无效或重复，请检查 src/site/catalog.ts')
    ids.add(item.id)
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80 ||
        !integer(item.price,1,100_000_000) || !integer(item.credits,1,1_000_000) ||
        item.cnyPrice !== undefined && !integer(item.cnyPrice,0,100_000_000) ||
        !['once','month','year'].includes(item.interval))
      throw Error('请检查 src/site/catalog.ts 中的商品名、价格、积分与付费周期')
  }
}

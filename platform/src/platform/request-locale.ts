import { english } from './server-messages.ts'
import { isChinese } from '../locale.ts'

export type Language = 'en' | 'zh'
// Navigation wins over a browser's preferred language; a Chinese speaker may deliberately visit /.
export function requestLanguage(req: Request): Language {
  const selected = req.headers.get('x-tenon-language')
  if (selected === 'zh' || selected === 'en') return selected
  const ref = req.headers.get('referer')
  if (ref && URL.canParse(ref)) {
    const u = new URL(ref)
    if (u.origin === new URL(req.url).origin && !u.pathname.startsWith('/api/')) return isChinese(u.pathname) ? 'zh' : 'en'
  }
  for (const {name,q} of (req.headers.get('accept-language') ?? '').split(',').map(s => {
    const [name,weight] = s.trim().toLowerCase().split(';')
    return {name:name.split('-')[0],q:weight ? Number(weight.trim().replace(/^q=/,'')):1}
  }).filter(x=>x.q>0 && x.q<=1).sort((a,b)=>b.q-a.q)) {
    if (q && (name==='zh' || name==='en')) return name
  }
  return 'zh' // Existing headless API callers without a locale.
}
const extras: Record<string,string> = {
  '注册赠送':'Signup credit grant', '管理员发放':'Administrator grant', '订单到账':'Order credited', '兑换码充值':'Code redemption',
  '积分到期':'Credits expired', '生成任务预占':'Reserved for generation', '管理员赠送会员':'Gift membership', '会员码兑换':'Membership code redemption',
  '兑换撤销，收回该笔未使用积分':'Redemption reversed; unused credits reclaimed.', '邀请试用积分':'Invited trial credits',
  '终止试用，收回未使用积分':'Trial ended; unused credits reclaimed.', '订单退款，收回积分':'Order refunded; credits reclaimed.',
  '付款已退回，任务取消':'Payment refunded; task cancelled.', '任务失败':'Task failed.', '任务失败，预占已释放':'Task failed; reserved credits released.',
  '服务商响应无效':'Invalid provider response.', '站点设置无法读取，请检查配置备份':'Cannot read the site settings. Check your configuration backup.',
  '服务暂时不可用':'Service temporarily unavailable.', '账号或密码错误':'Incorrect email or password.',
  '未获准登录':'Sign-in is not permitted.', '未能完成注册':'Registration could not be completed.',
  '登录未完成':'Sign-in did not complete.', '等待生成超时':'Generation timed out.',
  '生成未完整结束，预占已释放':'Generation was interrupted. Reserved credits were released.',
  '需要有效会话':'A valid session is required.', '生成失败':'Generation failed.',
  '用户名或密码错误':'Incorrect email or password.', '工单有新回复':'There is a new reply to your ticket.',
  '已授权管理员':'Administrator role granted.', '已移除管理员权限':'Administrator role removed.',
  '已完成注册':'Registration complete.', '已提交工单':'Support ticket submitted.', '工单已关闭':'Support ticket closed.',
  '账户已停用':'Account disabled.', '账户已恢复':'Account restored.',
  '订单已支付':'Payment received.', '订单已退款':'Order refunded.',
  '订单已退款，相关积分已扣回':'Order refunded. The associated refundable credits were reclaimed.',
  '推广申请':'Partner application', '提现状态变更':'Withdrawal update', '佣金调整':'Commission adjustment',
  '会员权益到账':'Membership granted', '兑换权益变更':'Redemption update', '兑换成功':'Redemption complete',
  '已停止续费':'Renewal stopped', '已取消续费':'Renewal cancelled', '作品已就绪':'Your work is ready',
  '任务未完成':'Task did not complete', '支付成功':'Payment received', '退款完成':'Refund complete',
  '欢迎加入':'Welcome', '积分到账':'Credits received', '等待审核':'Awaiting review', '已下架':'Unpublished',
  '审核完成':'Review complete', '客服回复':'Support reply', '服务状态更新':'Service update',
  '试用邀请':'Trial invitation', '试用已开始':'Trial started', '试用已撤销':'Trial revoked', '推广奖励':'Referral reward',
  '渠道推广申请已通过':'Your partner application was approved.', '渠道推广申请已退回':'Your partner application was returned.',
  '退款后佣金不足，提现申请已撤销':'Withdrawal cancelled: insufficient commission after the refund.',
  '受邀用户订单已退款，相关佣金已撤回':'The referred order was refunded and its commission was reversed.',
  '受邀用户已付款，推广佣金已到账':'The referred customer paid. Commission was credited.',
  'Stripe 自动续费已关闭，本期权益保留至到期日':'Stripe renewal stopped. Benefits remain available until the end of the term.',
  '已调整注册赠送和展示申请价格':'Signup benefits and showcase pricing updated.',
  '已调整推广分佣与提现规则':'Commission and withdrawal rules updated.',
  '生成任务已完成':'Generation completed.', '已删除对话':'Conversation deleted.',
  '订阅将在本期结束时终止':'The subscription ends after the current term.',
  '提现申请已提交':'Withdrawal request submitted.', '提现已打款':'Withdrawal paid.',
  '申请已驳回，佣金已退回':'Withdrawal declined. Commission was returned.',
  '展示申请已提交审核':'Showcase submission queued for review.', '展示申请已退回并退款':'Showcase submission returned and refunded.',
  '项目已下架；原订单保留，可修改后重新送审':'Showcase unpublished. Revise and resubmit using the original order.',
  '创建展示申请':'Showcase submission created.', '展示申请已通过并发布':'Showcase submission approved and published.',
  '请在「我的提交」查看意见并修改，重新送审无需付款':'Read the feedback in My submissions and revise. No new payment is required.',
  '修改稿已提交审核，沿用原订单':'Revision submitted using the original order.',
  '全额退款，收回本单剩余积分':'Full refund; remaining credits from this order reclaimed.',
  'Creem 自动续费已关闭，本期权益保留至到期日':'Creem renewal stopped. Benefits remain available until the end of the term.',
  'Creem 已恢复自动续费':'Creem auto-renewal resumed.',
  'PNG 格式无效，需使用 8 位、非交错的灰度或 RGB 图片':'Invalid PNG image. Use an 8-bit non-interlaced grayscale or RGB PNG.',
  '所选模型已停用':'The selected model is no longer enabled.',
  '生成服务暂时不可用':'Generation service is temporarily unavailable.',
  '媒体生成未完成':'Media generation did not complete.',
  '请检查认证与应用的站点地址':'Check the authentication and application site URLs.',
  '企微地址无效':'Invalid WeCom webhook URL.',
  '未知渠道':'Unknown notification channel.',
  '请配置 HTTPS 地址':'Configure an HTTPS endpoint.',
  '通知渠道拒绝请求':'Notification channel rejected the request.',
  '网络异常或响应无效':'Network error or invalid response.',
}
const chinese: Record<string,string> = {
  'Avatar not found':'未找到头像',
  'Invalid category name':'分类名称无效',
  'Editorial access required':'需要内容编辑权限',
  'Method not allowed':'不支持的请求方式',
  'Only administrators can manage the category catalog':'仅管理员可管理分类目录',
  'Invalid category operation':'分类操作无效',
  'Category not found':'未找到分类',
  'Restore the category before renaming it':'请先恢复该分类再重命名',
  'That category name already exists':'该分类名称已存在',
  'Category catalog is full':'分类目录已达上限',
  'Unsupported image format':'不支持的图片格式',
  'Invalid or unsupported still image':'图片格式无效或不支持',
  'Image exceeds the normalized size limit':'转换后的图片超出大小限制',
  'Invalid bot endpoint':'机器人通知地址无效',
}
const patterns: [RegExp,string][] = [
  [/^参数 (\w+) 格式不正确$/, 'Invalid value for $1.'],
  [/^生成完成，已扣除预占的 (\d+) 点$/, 'Generation completed; $1 reserved credits consumed.'],
  [/^任务失败，(\d+) 点所属订单已退款，(\d+) 点已到期$/,'Task failed; $1 credits belonged to a refunded order and $2 had expired.'],
  [/^任务失败，(\d+) 点所属订单已退款$/,'Task failed; $1 credits belonged to a refunded order.'],
  [/^任务失败，(\d+) 点已到期$/,'Task failed; $1 credits had expired.'],
  [/^已收到 (\d+) 点新用户积分，有效期 (\d+) 天$/, 'Received $1 signup credits, valid for $2 days.'],
  [/^已提交任务，预占 (\d+) 点$/, 'Task submitted. $1 credits reserved.'],
  [/^成功兑换 (\d+) 点积分$/, 'Redeemed $1 credits.'],
  [/^管理员发放了 (\d+) 点积分$/, 'Administrator granted $1 credits.'],
  [/^订单已支付，到账 (\d+) 点$/, 'Payment received. $1 credits added.'],
  [/^推广佣金将在 (\d+) 天后解冻$/, 'Commission becomes available after $1 days.'],
  [/^兑换已撤销，收回 (\d+) 点未使用积分$/, 'Redemption revoked; $1 unused credits reclaimed.'],
  [/^试用邀请已撤销，收回 (\d+) 点未使用积分$/, 'Trial revoked; $1 unused credits reclaimed.'],
  [/^创建 (.+) 订单$/s,'Order created: $1.'], [/^已更新商品 (.+)$/s,'Product updated: $1.'],
  [/^发布文章《(.+)》$/s,'Article published: $1.'], [/^移除文章《(.+)》$/s,'Article removed: $1.'],
  [/^获得 (.+) 会员 (\d+) 天和 (\d+) 点积分$/s,'Received $2 days of $1 membership and $3 credits.'],
  [/^恢复兑换码尾号 (.+)$/,'Redemption code ending in $1 enabled.'], [/^停用兑换码尾号 (.+)$/,'Redemption code ending in $1 disabled.'],
  [/^收到 (.+) 试用邀请，可到账单中领取$/s,'Trial invitation for $1. Open Billing to accept.'],
  [/^已开始 (.+) 试用$/s,'Started a trial of $1.'],
]
export function systemText(value:string, lang:Language, fallback:string) {
  if (lang==='zh') return Object.hasOwn(chinese,value) ? chinese[value] : value
  if (!/\p{Script=Han}/u.test(value)) return value
  if (Object.hasOwn(extras,value)) return extras[value]
  if (Object.hasOwn(english,value)) return english[value]
  for (const [pattern,replacement] of patterns) if (pattern.test(value)) return value.replace(pattern,replacement)
  return fallback
}
export function errorText(message:string,lang:Language,status=400) {
  return systemText(message,lang, ({401:'Sign in to continue.',403:'Permission denied.',404:'Not found.',409:'The record has changed. Refresh before trying again.',429:'Too many requests. Try again later.'} as Record<number,string>)[status] ?? (status>=500?'Service temporarily unavailable.':'The request could not be completed. Check the supplied details.'))
}
type CopyRow = {body?:string; title?:string; error?:string}
export function localizedRows(rows: unknown, type:'timeline'|'notifications'|'tasks',lang:Language) {
  if (!Array.isArray(rows) || lang==='zh') return
  for(const row of rows as CopyRow[]) {
    if (type==='tasks') { if (row.error) row.error=errorText(row.error,lang); continue }
    if (row.body) row.body=systemText(row.body,lang,'Account activity updated.')
    if (row.title) row.title=systemText(row.title,lang,'Account update')
  }
}
// Operates only on server-authored presentation fields; posts, ticket messages, prompts, and names are untouched.
export function localizedResults(name:string,result:unknown,lang:Language) {
  if (lang==='zh' || !result || typeof result!=='object') return
  const r=result as Record<string,unknown>
  const ledger = name==='my.ledger' || name==='billing.creditLedger' ? r.items : (name==='state' || name==='workspace.read') ? r.ledger : null
  if(Array.isArray(ledger)) for(const item of ledger) if(typeof item.reason==='string') item.reason=systemText(item.reason,lang,item.reason) // keep operator-entered notes
  if(name==='delivery.list' && Array.isArray(r.items)) for(const item of r.items) if(typeof item.lastError==='string') item.lastError=systemText(item.lastError,lang,item.lastError)
  for (const k of ['timeline','notifications','tasks'] as const) {
    if(name==='workspace.read' || name==='state') localizedRows(r[k],k,lang)
    if(name==='my.'+k || (k==='timeline' && ['admin.timeline','admin.activity'].includes(name))) localizedRows(r.items,k,lang)
  }
}

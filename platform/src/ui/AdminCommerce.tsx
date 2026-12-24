import { siteFetch } from './common'
import { ChoiceField } from '../components/blocks/editorial-fields'
import { Promotions } from './Promotions'
import { Badge } from '../components/ui/feedback'
import { Button, buttonVariants } from '../components/ui/button'
import { Input, Textarea } from '../components/ui/input'
import { useState } from 'react'
import { Plus, Download, Pencil } from 'lucide-react'
import { enabled, product } from '../product'
import { Copy, Modal, Send, date, money, useUi, values, type Plan, type RedeemCode } from './common'
import { AdminList, Table } from './AdminList'

const cents = (text: string) => Math.round(Number(text) * 100)
export function MemberFields() {
  const {
    state: { data },
    t,
  } = useUi()
  const plans = data.plans.filter((p) => (p.interval !== 'once' || p.id === product.lifetime?.id) && p.enabled !== false)
  return (
    <>
      <ChoiceField label={t('会员套餐', 'Membership plan')} name="planId" required placeholder={plans.length ? t('选择套餐', 'Choose plan') : t('当前无可用会员套餐', 'No membership plans available')} choices={plans.map(p => ({value:p.id,label:p.name+' · '+p.id+(p.credits?' · '+p.credits+' '+t('积分','credits'):'')}))} />
      <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
        {t('会员有效期（天）', 'Membership duration (days)')}
        <Input name="memberDays" type="number" min="1" max="3650" defaultValue={30} required />
      </label>
    </>
  )
}

export function Catalog() {
  const {
    state: { data },
    t,
    run,
    notify,
  } = useUi()
  const [editing, set] = useState<string>()
  const plans = data.admin!.plans ?? data.plans
  const plan = plans.find((p) => p.id === editing)
  const intervals: Record<string, string> = {
    month: t('月付', 'Monthly'),
    year: t('年付', 'Yearly'),
    once: t('一次性', 'One-time'),
  }
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl leading-tight font-semibold tracking-tight">{t('商品目录', 'Catalog')}</h2>
        {!product.lifetime && <Button variant="default" onClick={() => set('')}>
          <Plus />
          {t('新增套餐', 'New plan')}
        </Button>}
      </div>
      <Promotions plans={plans} />
      <AdminList<Plan>
        operation="billing.plans"
        placeholder={t('搜索商品名称或编号', 'Search plans or IDs')}
        render={(page) => (
          <Table
            columns={[
              t('名称', 'Name'),
              t('价格', 'Price'),
              t('周期', 'Interval'),
              ...(product.lifetime ? [] : [t('积分', 'Credits')]),
              t('状态', 'Status'),
              t('操作', 'Actions'),
            ]}
            rows={page.map((p) => [
              <div>
                <b>{p.name}</b>
                <small className="block text-sm leading-relaxed text-muted-foreground">{p.id}</small>
              </div>,
              <div>
                {money(p.price)}
                {p.cnyPrice ? (
                  <small className="block text-sm leading-relaxed text-muted-foreground">
                    {money(p.cnyPrice, 'CNY')}
                  </small>
                ) : null}
              </div>,
              intervals[p.interval],
              ...(product.lifetime ? [] : [p.credits]),
              <Badge tone={p.enabled === false ? 'neutral' : 'success'}>
                {p.enabled === false ? t('下架', 'Inactive') : t('在售', 'Active')}
              </Badge>,
              <Button variant="outline" onClick={() => set(p.id)}>
                <Pencil />
                {t('编辑', 'Edit')}
              </Button>,
            ])}
          />
        )}
      />
      {!product.lifetime && <form
        className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6"
        key={[data.signupCredits, data.signupDays, data.submissionPrice].join('-')}
        onSubmit={(e) => {
          const { signupCredits, signupDays, submissionPrice } = values(e)
          void run('billing.settings', {
            signupCredits: +signupCredits,
            signupDays: +signupDays,
            submissionPrice: submissionPrice ? cents(submissionPrice) : data.submissionPrice,
          })
        }}
      >
        <h2 className="text-xl leading-tight font-semibold tracking-tight">
          {t('注册与投稿', 'Signup and submissions')}
        </h2>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            {t('注册赠送积分', 'Signup credits')}
            <Input
              type="number"
              name="signupCredits"
              required
              min="0"
              max="1000000"
              defaultValue={data.signupCredits}
            />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            {t('有效期（天）', 'Valid for (days)')}
            <Input type="number" name="signupDays" min="1" max="3650" required defaultValue={data.signupDays} />
          </label>
          {enabled('showcase') && (
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('投稿费（美元）', 'Submission fee (USD)')}
              <Input
                type="number"
                min="0.01"
                step=".01"
                name="submissionPrice"
                required
                defaultValue={data.submissionPrice / 100}
              />
            </label>
          )}
        </div>
        <div>
          <Send variant="dark">{t('保存设置', 'Save settings')}</Send>
        </div>
      </form>}
      {editing !== undefined && (
        <Modal close={() => set(undefined)} title={plan ? t('编辑套餐', 'Edit plan') : t('新增套餐', 'New plan')}>
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              const fields = values(e)
              if (!plan && plans.some((p) => p.id === fields.id)) {
                notify(t('此商品编号已存在', 'Plan ID already exists'))
                return
              }
              void run(
                'billing.plan',
                {
                  ...fields,
                  interval: plan?.interval ?? fields.interval,
                  enabled: fields.enabled === 'yes',
                  price: cents(fields.price),
                  credits: product.lifetime ? 0 : +fields.credits,
                  cnyPrice: product.lifetime ? 0 : cents(fields.cnyPrice),
                },
                () => {
                  set(undefined)
                  notify(t('套餐已保存', 'Plan saved'))
                },
              )
            }}
          >
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('套餐名称', 'Plan name')}
              <Input name="name" maxLength={80} required defaultValue={plan?.name} />
            </label>
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('商品编号', 'Plan ID')}
              <Input
                name="id"
                placeholder="example-month"
                pattern="[a-z][a-z0-9]*(-[a-z0-9]+)*"
                maxLength={32}
                readOnly={!!plan}
                defaultValue={plan?.id}
                required
              />
            </label>
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              {!product.lifetime && <><ChoiceField label={t('周期', 'Interval')} name="interval" disabled={!!plan} defaultValue={plan?.interval ?? 'once'} choices={Object.entries(intervals).map(([value,label])=>({value,label}))} />
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
                {t('积分', 'Credits')}
                <Input name="credits" type="number" min="1" max="1000000" required defaultValue={plan?.credits} />
              </label></>}
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
                {t('美元价格', 'USD price')}
                <Input
                  name="price"
                  type="number"
                  min=".01"
                  step=".01"
                  required
                  defaultValue={plan ? plan.price / 100 : undefined}
                />
              </label>
              {!product.lifetime && <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
                {t('人民币价格', 'CNY price')}
                <Input
                  name="cnyPrice"
                  type="number"
                  min="0"
                  step=".01"
                  placeholder={t('留空禁用', 'Blank to disable')}
                  defaultValue={plan?.cnyPrice ? plan.cnyPrice / 100 : undefined}
                />
              </label>}
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input
                className="size-4 accent-primary"
                type="checkbox"
                name="enabled"
                value="yes"
                defaultChecked={plan?.enabled !== false}
              />
              {t('在定价页销售', 'List on pricing page')}
            </label>
            <Send>{t('保存套餐', 'Save plan')}</Send>
          </form>
        </Modal>
      )}
    </div>
  )
}

type Campaign = {
  id: string
  name: string
  status: string
  policy: string
  createdAt: number
  codeCount: number
  claimCount: number
}
type CampaignClaim = { userId: string; claimedAt: number; codeSuffix: string }
type CodeClaim = { userId: string; claimedAt: number; status: 'active' | 'revoked' | 'historical' }

export function Codes() {
  const { t, run, notify, busy } = useUi()
  const [review, inspect] = useState<{
    input: object
    credits: number
    claims: number
    memberDays: number
    unit: number
    once: boolean
    creditDays?: number
  }>()
  const [checking, checkingNow] = useState(false)
  const label = (c: Campaign) => c.name || t('未命名批次', 'Unnamed batch') + ' · ' + c.id.slice(0, 8)
  const [open, set] = useState(false),
    [member, choose] = useState(!!product.lifetime),
    [batch, result] = useState<string[]>([]),
    [campaignName, setCampaignName] = useState(''),
    [selected, select] = useState<Campaign>(),
    [codeCampaign, filterCodes] = useState<Campaign>(),
    [claimCode, chooseClaimCode] = useState<string>(),
    [revoke, chooseRevoke] = useState<CodeClaim>()
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <small className="block text-sm leading-relaxed text-muted-foreground">
          {t(
            '新批次默认每位用户限领一次。历史兑换码继续按原规则领取。',
            'New batches default to one claim per account. Existing codes keep their original rules.',
          )}
        </small>
        <Button
          variant="default"
          onClick={() => {
            setCampaignName('')
            set(true)
          }}
        >
          <Plus />
          {t('生成兑换码', 'Create codes')}
        </Button>
      </div>
      <section className="grid min-w-0 gap-3" aria-labelledby="redeem-campaigns-heading">
        <h3 className="text-base font-semibold" id="redeem-campaigns-heading">
          {t('兑换活动', 'Redemption campaigns')}
        </h3>
        <AdminList<Campaign>
          operation="redeem.campaigns"
          placeholder={t('搜索活动名称或 ID', 'Search campaign name or ID')}
          render={(page) => (
            <Table
              columns={[
                t('活动', 'Campaign'),
                t('领取规则', 'Claim rule'),
                t('码数 / 领取次数', 'Codes / claims'),
                t('状态', 'Status'),
                t('操作', 'Actions'),
              ]}
              rows={page.map((c) => [
                <div>
                  {label(c)}
                  <small className="block text-sm leading-relaxed text-muted-foreground">
                    {date(c.createdAt)}
                  </small>
                </div>,
                c.policy === 'once'
                  ? t('每人每活动一次', 'Once per account per campaign')
                  : t('每人每码一次', 'Once per account per code'),
                c.codeCount + ' / ' + c.claimCount,
                c.status === 'active' ? t('未暂停', 'Not paused') : t('已暂停', 'Paused'),
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Button variant="outline" onClick={() => filterCodes(c)}>
                    {t('查看码', 'View codes')}
                  </Button>
                  <Button variant="outline" onClick={() => select(c)}>
                    {t('领取记录', 'Claims')}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() =>
                      void run('redeem.campaignState', {
                        id: c.id,
                        status: c.status === 'active' ? 'paused' : 'active',
                      })
                    }
                  >
                    {c.status === 'active' ? t('暂停领取', 'Pause claims') : t('恢复领取', 'Resume claims')}
                  </Button>
                </div>,
              ])}
            />
          )}
        />
      </section>
      {selected && (
        <Modal title={label(selected) + ' · ' + t('领取记录', 'Claims')} close={() => select(undefined)}>
          <AdminList<CampaignClaim>
            operation="redeem.campaignClaims"
            campaignId={selected.id}
            placeholder={t('搜索账户 ID 或码尾号', 'Search account ID or code suffix')}
            render={(page) => (
              <Table
                columns={[t('账户 ID', 'Account ID'), t('领取时间', 'Claimed at'), t('兑换码尾号', 'Code suffix')]}
                rows={page.map((c) => [c.userId, new Date(c.claimedAt).toLocaleString(), c.codeSuffix])}
              />
            )}
          />
        </Modal>
      )}
      <section className="grid min-w-0 gap-3" aria-labelledby="redeem-codes-heading">
        <h3 className="text-base font-semibold" id="redeem-codes-heading">
          {t('兑换码', 'Redemption codes')}
        </h3>
        {codeCampaign && (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <small className="block text-sm leading-relaxed text-muted-foreground">{label(codeCampaign)}</small>
            <Button variant="outline" onClick={() => filterCodes(undefined)}>
              {t('查看全部兑换码', 'Show all codes')}
            </Button>
          </div>
        )}
        <AdminList<RedeemCode>
          key={codeCampaign?.id}
          campaignId={codeCampaign?.id}
          operation="redeem.list"
          placeholder={t('搜索兑换码或商品编号', 'Search codes or plan IDs')}
          render={(page) => (
            <Table
              columns={[
                t('兑换码', 'Code'),
                t('权益', 'Benefit'),
                t('已用 / 限额', 'Used / limit'),
                t('到期日', 'Expires'),
                t('操作', 'Actions'),
              ]}
              rows={page.map((c) => [
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <code className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{c.code}</code>
                  <Copy value={c.code} />
                </div>,
                c.planId
                  ? c.planId + ' · ' + c.memberDays + t(' 天', ' days') + (c.amount ? ' · ' + c.amount + t(' 积分', ' credits') : '')
                  : c.amount + t(' 积分', ' credits'),
                c.used + ' / ' + c.limit,
                <div className="grid gap-1">
                  {date(c.expiresAt)}
                  {c.disabledAt !== undefined && <span>{t('已停用', 'Disabled')}</span>}
                  {c.creditDays !== undefined && <span>{c.creditDays} {t('天兑得积分有效期', 'days of credit validity')}</span>}
                </div>,
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => chooseClaimCode(c.code)}>{t('领取记录','Claims')}</Button>
                  <Button variant="outline" disabled={busy} onClick={() => void run('redeem.codeState',
                    { code: c.code, active: c.disabledAt !== undefined })}>
                    {c.disabledAt === undefined ? t('停用此码', 'Disable code') : t('恢复此码', 'Enable code')}
                  </Button>
                </div>,
              ])}
            />
          )}
        />
      </section>
      {claimCode && !revoke && (
        <Modal title={t('兑换码领取记录','Code claims') + ' · ' + claimCode.slice(-6)} close={() => chooseClaimCode(undefined)}>
          <AdminList<CodeClaim> operation="redeem.codeClaims" code={claimCode}
            placeholder={t('搜索账户 ID', 'Search account ID')} render={items => <Table
              columns={[t('账户 ID', 'Account ID'), t('领取时间', 'Claimed at'), t('状态', 'Status'), t('操作', 'Actions')]}
              rows={items.map(claim => [
                claim.userId,
                date(claim.claimedAt),
                claim.status === 'revoked' ? t('已撤销', 'Revoked')
                  : claim.status === 'historical' ? t('历史记录，无法自动撤销', 'Historical; no automatic revocation')
                  : t('已领取', 'Claimed'),
                claim.status === 'active' ? <Button variant="outline" onClick={() => chooseRevoke(claim)}>
                  {t('撤销此笔', 'Revoke claim')}
                </Button> : null,
              ])}
            />} />
        </Modal>
      )}
      {claimCode && revoke && (
        <Modal title={t('确认撤销一笔兑换', 'Confirm claim revocation')} close={() => chooseRevoke(undefined)}>
          <p className="break-all">{t('账户', 'Account')}：{revoke.userId} · {t('码尾号', 'Code suffix')} {claimCode.slice(-6)}</p>
          <p className="text-sm text-muted-foreground">{t(
            '仅收回此笔未使用积分并结束此笔未履行的会员时间。不追缴已使用积分，不取消进行中的任务，也不恢复领取次数。',
            'Removes only unspent credits and remaining membership from this claim. Spent credits and in-flight tasks are unaffected; claim limits are not reset.',
          )}</p>
          <Button variant="destructive" disabled={busy} onClick={() => void run('redeem.revoke',
            { code: claimCode, userId: revoke.userId }, () => chooseRevoke(undefined))}>
            {t('确认撤销','Confirm revocation')}
          </Button>
        </Modal>
      )}
      {open && (
        <Modal title={t('生成兑换码', 'Create codes')} close={() => set(false)}>
          <form
            className="grid min-w-0 gap-4"
            onSubmit={async (e) => {
              const { amount, days, limit, count, planId, memberDays, campaignPolicy, creditDays } = values(e)
              const input = {
                ...(member ? { planId, memberDays: +memberDays } : { amount: +amount }),
                days: +days,
                limit: +limit,
                count: +count,
                campaignPolicy,
                ...(creditDays && { creditDays: +creditDays }),
                ...(campaignName.trim() && { campaignName: campaignName.trim() }),
              }
              checkingNow(true)
              try {
                const response = await siteFetch('/api/actions/redeem.create', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'X-Preview': 'true' },
                  body: JSON.stringify(input),
                })
                const reply = await response.json()
                if (!response.ok) throw Error(reply.error || 'HTTP ' + response.status)
                inspect({
                  input,
                  ...reply.quote.gross,
                  unit: reply.quote.credits,
                  once: campaignPolicy === 'once',
                  creditDays: creditDays ? +creditDays : undefined,
                })
                set(false)
              } catch (err) {
                notify(err instanceof Error ? err.message : t('预览失败', 'Preview failed'))
              } finally {
                checkingNow(false)
              }
            }}
          >
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('活动名称（可选）', 'Campaign name (optional)')}
              <Input value={campaignName} maxLength={80} onChange={(e) => setCampaignName(e.target.value)} />
            </label>
            <ChoiceField label={t('领取规则', 'Claim rule')} name="campaignPolicy" defaultValue="once" choices={[{value:'once',label:t('每人每活动一次','Once per account per campaign')},{value:'per-code',label:t('每人每码一次','Once per account per code')}]} />
            {!product.lifetime && <ChoiceField label={t('权益类型', 'Benefit')} value={member ? 'plan' : 'credits'} change={v=>choose(v === 'plan')} choices={[{value:'credits',label:t('积分','Credits')},{value:'plan',label:t('会员','Membership')}]} />}
            {member ? (
              <MemberFields />
            ) : (
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
                {t('每次兑换积分', 'Credits per redemption')}
                <Input name="amount" type="number" min="1" required />
              </label>
            )}
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
                {t('生成数量', 'Batch size')}
                <Input name="count" type="number" min="1" max="100" defaultValue={1} required />
              </label>
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
                {t('每码可用次数', 'Uses per code')}
                <Input name="limit" type="number" min="1" max="100000" defaultValue={1} required />
              </label>
            </div>
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('兑换期限（天）', 'Code lifetime (days)')}
              <Input name="days" type="number" min="1" max="3650" defaultValue={30} required />
            </label>
            {!product.lifetime && <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              {t('兑得积分有效期（天，可选）', 'Credit validity after claiming (days, optional)')}
              <Input name="creditDays" type="number" min="1" max="3650" />
              <small className="font-normal text-muted-foreground">{t(
                '从实际领取日计算。留空时积分码不设积分期限，会员码积分有效至会员权益结束。',
                'Starts on the claim date. If blank, credit-only codes do not expire; membership credits expire with the membership.',
              )}</small>
            </label>}
            <small className="block text-sm leading-relaxed text-muted-foreground">
              {product.lifetime ? t('每批最多发放 36,500 会员天。','Up to 36,500 membership days per batch.') : t(
                '每批上限：100 万积分、36,500 会员天。',
                'Per batch: up to 1,000,000 credits and 36,500 membership days.',
              )}
            </small>
            <Button type="submit" disabled={checking}>
              {t('预览整批权益', 'Preview batch')}
            </Button>
          </form>
        </Modal>
      )}
      {review && (
        <Modal title={t('确认批次额度', 'Review batch limits')} close={() => inspect(undefined)}>
          <p>
            {review.once
              ? t('每人整个批次限领一次。', 'One claim per account across this batch.')
              : t('每个账户可领取多个不同的码。', 'Each account may claim several different codes.')}
          </p>
          <dl
            className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 rounded-control bg-muted p-3 text-sm [&_dd]:font-semibold [&_dd]:tabular-nums"
          >
            <dt>{t('最多领取次数', 'Maximum claims')}</dt>
            <dd>{review.claims.toLocaleString()}</dd>
            {!product.lifetime && <><dt>{t('最多发放积分', 'Maximum credits')}</dt>
            <dd>{review.credits.toLocaleString()}</dd></>}
            <dt>{t('会员总天数上限', 'Maximum membership days')}</dt>
            <dd>{review.memberDays.toLocaleString()}</dd>
            {review.creditDays !== undefined && <><dt>{t('兑得积分有效期', 'Credit validity after claim')}</dt>
              <dd>{review.creditDays} {t('天', 'days')}</dd></>}
          </dl>
          <Button
            disabled={busy}
            onClick={() =>
              void run('redeem.create', { ...review.input, expectedCredits: review.unit }, (r) => {
                inspect(undefined)
                result(r.codes ?? [r.code!])
              })
            }
          >
            {t('确认生成', 'Generate codes')}
          </Button>
        </Modal>
      )}
      {batch.length > 0 && (
        <Modal
          title={t('已生成 ' + batch.length + ' 个兑换码', batch.length + ' codes created')}
          close={() => result([])}
        >
          <Textarea
            aria-label={t('本批次兑换码', 'Generated codes')}
            className="font-mono text-sm"
            readOnly
            rows={8}
            value={batch.join('\n')}
          />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Copy value={batch.join('\n')} />
            <a
              className={buttonVariants({ variant: 'secondary' })}
              href={'data:text/plain;charset=utf-8,' + encodeURIComponent(batch.join('\n'))}
              download="codes.txt"
            >
              <Download />
              {t('下载此批次', 'Download batch')}
            </a>
          </div>
        </Modal>
      )}
    </div>
  )
}

// @module affiliate
export function Commission() {
  const {
    state: {
      data: {
        affiliate: { policy },
      },
    },
    run,
    t,
  } = useUi()
  const [mode, set] = useState(policy?.mode ?? 'all')
  if (!policy) return null
  return (
    <form
      className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6"
      onSubmit={(e) => {
        const { rate, freezeDays, firstN, minimum } = values(e)
        void run('affiliate.configure', {
          basisPoints: cents(rate),
          mode,
          firstN: firstN ? +firstN : policy.firstN,
          freezeDays: +freezeDays,
          minimum: cents(minimum),
        })
      }}
    >
      <h2 className="text-xl leading-tight font-semibold tracking-tight">{t('佣金规则', 'Referral policy')}</h2>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
          {t('美元订单返佣比例（%）', 'USD commission (%)')}
          <Input
            name="rate"
            type="number"
            step=".01"
            min="0"
            max="100"
            required
            defaultValue={policy.basisPoints / 100}
          />
        </label>
        <ChoiceField label={t('适用订单', 'Eligible orders')} value={mode} change={set} choices={[{value:'all',label:t('全部订单','All orders')},{value:'first',label:t('首单','First order')},{value:'firstN',label:t('前 N 单','First N orders')}]} />
        {mode === 'firstN' && (
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            {t('订单数量', 'Order count')}
            <Input name="firstN" type="number" min="1" max="1000" required defaultValue={policy.firstN} />
          </label>
        )}
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
          {t('冻结期（天）', 'Hold (days)')}
          <Input name="freezeDays" type="number" min="0" max="365" required defaultValue={policy.freezeDays} />
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
          {t('最低提现额（美元）', 'Payout minimum (USD)')}
          <Input
            name="minimum"
            type="number"
            min=".01"
            max="100000"
            step=".01"
            required
            defaultValue={policy.minimum / 100}
          />
        </label>
      </div>
      <div>
        <Send variant="dark">{t('保存规则', 'Save policy')}</Send>
      </div>
    </form>
  )
}
// @end

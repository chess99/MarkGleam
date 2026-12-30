import { useState } from 'react'
import { Download, Plus } from 'lucide-react'
import { product } from '../../../product'
import { ChoiceField } from '../../../components/blocks/editorial-fields'
import { Button, buttonVariants } from '../../../components/ui/button'
import { Input, Textarea } from '../../../components/ui/input'
import { Copy, Modal, date, siteFetch, useUi, values } from '../../../ui/common'
import { AdminList, Table } from '../../../ui/AdminList'
import { MemberFields, membershipPlans } from '../../billing/ui/AdminCommerce'

type RedeemCode = {
  disabledAt?: number
  creditDays?: number
  planId?: string
  memberDays?: number
  code: string
  amount: number
  used: number
  limit: number
  expiresAt: number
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
type CodeClaim = { userId: string; claimedAt: number; status: 'active' | 'revoked' }

export default function Codes() {
  const { t, state, run, notify, busy } = useUi('redeem.create', 'redeem.revoke', 'redeem.codeState', 'redeem.campaignState')
  const canGrantMembership = membershipPlans(state.data.plans).length > 0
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
            '新批次默认每位用户限领一次。也可选择每人每码一次。',
            'New batches default to one claim per account. You can also allow one claim per code.',
          )}
        </small>
        {product.lifetime && !canGrantMembership ? (
          <p className="text-sm text-muted-foreground">{t('先上架会员套餐，再生成兑换码。', 'List a membership plan to create codes.')}</p>
        ) : (
          <Button
            variant="default"
            onClick={() => {
              if (!canGrantMembership) choose(false)
              setCampaignName('')
              set(true)
            }}
          >
            <Plus />
            {t('生成兑换码', 'Create codes')}
          </Button>
        )}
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
                    disabled={busy}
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
          <p className="text-sm text-muted-foreground">{product.lifetime
            ? t('撤销后将收回本次兑换剩余的会员时长，领取次数不会恢复。', 'This removes the remaining access from this claim. The claim limit will not reset.')
            : t(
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
            {!product.lifetime && canGrantMembership && <ChoiceField label={t('权益类型', 'Benefit')} value={member ? 'plan' : 'credits'} change={v=>choose(v === 'plan')} choices={[{value:'credits',label:t('积分','Credits')},{value:'plan',label:t('会员','Membership')}]} />}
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

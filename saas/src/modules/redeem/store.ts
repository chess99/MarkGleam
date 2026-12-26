import { sql, type SQL } from 'drizzle-orm'
import type { ModuleStore } from '../../platform/module.ts'
import type { Selection } from '../../platform/db/select.ts'
import type { RedeemState } from './domain/model.ts'
import { catalogPreview, plan } from '../billing/platform/db/selection.ts'
import { loadWallet } from '../billing/platform/db/wallet.ts'
import { registerRedemptionWrites } from './platform/writes.ts'
import search from './search.ts'

const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

async function codes(q: Selection, tail: SQL) {
  const rows = await q.repo.list<RedeemState['codes'][number] & { limitCount: number }>('redeemCodes', tail)
  q.s.domain.codes = rows.map(({ limitCount, ...row }) => ({ ...row, limit: limitCount }))
}

export default {
  name: 'redeem',
  search,
  async page(q, { route, admin }) {
    if (admin && route === '/admin/codes') await catalogPreview(q)
  },
  async prepare(q, name, input, id) {
    const { repo } = q, d = q.s.domain, item = text(input.id), user = text(input.userId)
    if (['redeem.create', 'redeem.campaignState', 'redeem.codeState'].includes(name)) await repo.window?.global()
    switch (name) {
      case 'redeem.create':
        if (input.planId) await plan(q, text(input.planId))
        break
      case 'redeem.campaignState':
        d.redeemCampaigns = await repo.list('redeemCampaigns', sql`WHERE id=${item}`)
        break
      case 'redeem.codeState':
        await codes(q, sql`WHERE code=${text(input.code).toUpperCase()} ${repo.pg ? sql`FOR UPDATE` : sql``}`)
        break
      case 'redeem.revoke': {
        if (!(await q.users(sql`WHERE id=${user}`)).length) break
        const w = await q.space(user)
        d.redeemClaims = await repo.list('redeemClaims', sql`WHERE code=${text(input.code).toUpperCase()}
          AND user_id=${user} AND workspace_id=${w} ${repo.pg ? sql`FOR UPDATE` : sql``}`)
        const grantId = d.redeemClaims[0]?.rights?.grantId
        if (!grantId || d.redeemClaims[0].rights?.revokedAt !== undefined) break
        d.memberships = await repo.list('memberships', sql`WHERE user_id=${user} AND workspace_id=${w}
          AND (id=${grantId} OR expires_at>${q.now})`)
        return loadWallet(q, user, { batch: grantId })
      }
      case 'credits.redeem': {
        const code = text(input.code).toUpperCase()
        await codes(q, sql`WHERE code=${code}`)
        if (!d.codes.length) break
        const campaignId = d.codes[0].campaignId
        if (campaignId) {
          d.redeemCampaigns = await repo.list('redeemCampaigns', sql`WHERE id=${campaignId} ${repo.pg ? sql`FOR SHARE` : sql``}`)
          d.redeemCampaignClaims = await repo.list('redeemCampaignClaims', sql`WHERE campaign_id=${campaignId} AND user_id=${id}`)
        }
        d.redeemClaims = await repo.list('redeemClaims', sql`WHERE code=${code} AND user_id=${id}`)
        if (d.codes[0].planId) d.memberships = await repo.list('memberships', sql`WHERE user_id=${id} AND (starts_at IS NULL OR expires_at>starts_at) ORDER BY expires_at DESC, created_at DESC, id DESC LIMIT 1`)
        return loadWallet(q, id)
      }
    }
  },
  bind(s, unit) {
    registerRedemptionWrites(unit)
    unit.save('redeemCampaigns', () => s.domain.redeemCampaigns)
    unit.save('redeemCodes', () => s.domain.codes.map(item => ({ ...item, limitCount: item.limit })))
    unit.save('redeemClaims', () => s.domain.redeemClaims)
    unit.append('redeemCampaignClaims', () => s.domain.redeemCampaignClaims)
  },
} satisfies ModuleStore

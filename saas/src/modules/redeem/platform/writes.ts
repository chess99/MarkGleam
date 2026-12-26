import { sql } from 'drizzle-orm'
import type { UnitOfWork } from '../../../platform/db/repo.ts'

const redeemable = (now: number) => sql` AND disabled_at IS NULL AND used_count < limit_count AND expires_at > ${now}
      AND (campaign_id IS NULL OR EXISTS (
        SELECT 1 FROM redeem_campaigns WHERE id=redeem_codes.campaign_id AND status='active'
      ))`

export function registerRedemptionWrites(unit: UnitOfWork) {
  // 发生冲突时写入 0 行，由事务的行数断言回滚整次兑换。
  unit.registerWrites('redeemCampaignClaims', {
    onConflict: sql` ON CONFLICT (campaign_id, user_id) DO NOTHING`,
  })
  unit.registerWrites('redeemCodes', {
    update({ before, assignments, where, now }) {
      if (assignments.has('used_count')) {
        assignments.set('used_count', sql`used_count = used_count + 1`)
        where.append(redeemable(now))
      }
      if (assignments.has('disabled_at'))
        where.append(before.disabled_at == null ? sql` AND disabled_at IS NULL` : sql` AND disabled_at=${before.disabled_at}`)
    },
  })
  unit.registerWrites('redeemClaims', {
    update({ before, assignments, where }) {
      if (assignments.has('rights_json'))
        where.append(before.rights_json == null ? sql` AND rights_json IS NULL` : sql` AND rights_json=${before.rights_json}`)
    },
  })
}

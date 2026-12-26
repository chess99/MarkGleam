import { sql } from 'drizzle-orm'
import { list, type SearchModule } from '../../platform/db/search-types.ts'

export default {
  lists: {
    'affiliate.applications': () => list('affiliate_partners',
      sql`id,user_id,reason,status,note,reviewed_at,reviewer_id,created_at,
        CAST((SELECT COUNT(*) FROM affiliate_sources s JOIN affiliate_channels c ON c.id=s.channel_id
          WHERE c.user_id=affiliate_partners.user_id) AS INTEGER) AS signups,
        CAST((SELECT COUNT(*) FROM affiliate_sources s JOIN affiliate_channels c ON c.id=s.channel_id
          WHERE c.user_id=affiliate_partners.user_id AND EXISTS(
            SELECT 1 FROM orders o WHERE o.user_id=s.user_id AND o.paid_at IS NOT NULL)) AS INTEGER) AS buyers`,
      ['id','user_id','reason']),
    'affiliate.withdrawals': () => list('withdrawals',
      sql`id,user_id,amount,account,status,created_at,(SELECT reference FROM affiliate_payments WHERE id=withdrawals.id) AS transfer_reference`,
      ['id', 'user_id', 'account'], { account: 'email' }),
  },
  history: { withdrawals: { source: mine => sql`FROM withdrawals ${mine}` } },
} satisfies SearchModule

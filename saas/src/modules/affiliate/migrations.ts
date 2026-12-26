import type { Extension } from '../../platform/db/migrations.ts'

export default {
  module: 'affiliate', version: 1, name: '推广和提现',
  invalidReferences: [
    `SELECT 1 FROM affiliate_channels c WHERE NOT EXISTS(SELECT 1 FROM affiliate_partners p WHERE p.user_id=c.user_id AND p.status='approved')`,
    `SELECT 1 FROM orders o WHERE json_extract(o.commission_json,'$.channelId') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM affiliate_sources s JOIN affiliate_channels c ON c.id=s.channel_id
      WHERE s.user_id=o.user_id AND c.id=json_extract(o.commission_json,'$.channelId') AND c.user_id=json_extract(o.commission_json,'$.userId'))`,
    `SELECT 1 FROM affiliate_sources src JOIN affiliate_channels c ON c.id=src.channel_id
     WHERE NOT EXISTS(SELECT 1 FROM referrals r WHERE r.user_id=src.user_id AND r.invited_by=c.user_id)`,
    `SELECT 1 FROM affiliate_payments p JOIN withdrawals w ON w.id=p.id WHERE w.user_id<>p.user_id OR w.status<>'paid'
     OR w.amount<>(SELECT COALESCE(SUM(l.amount),0) FROM affiliate_allocations l WHERE l.payout_id=p.id)`,
    `SELECT 1 FROM affiliate_allocations l JOIN affiliate_payments p ON p.id=l.payout_id JOIN orders o ON o.id=l.order_id
     WHERE o.currency<>'USD' OR json_extract(o.commission_json,'$.userId') IS NOT p.user_id
     OR (SELECT SUM(z.amount) FROM affiliate_allocations z WHERE z.order_id=o.id)>json_extract(o.commission_json,'$.amount')`,
  ],
} satisfies Extension

import type { Extension } from '../../platform/db/migrations.ts'

export default {
  module: 'redeem', version: 1, name: '兑换码与活动',
  invalidReferences: [
    'SELECT 1 FROM redeem_codes c WHERE used_count<>(SELECT COUNT(*) FROM redeem_claims r WHERE r.code=c.code)',
    `SELECT 1 FROM redeem_claims r JOIN redeem_codes c ON c.code=r.code
      WHERE (c.amount>0 AND NOT EXISTS(SELECT 1 FROM credit_batches b WHERE b.id=json_extract(r.rights_json,'$.grantId')
          AND r.user_id=b.user_id AND r.workspace_id=b.workspace_id AND b.order_id IS NULL))
        OR (c.plan_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM memberships m
          WHERE m.id=json_extract(r.rights_json,'$.grantId') AND m.user_id=r.user_id AND m.workspace_id=r.workspace_id
          AND m.plan_id=c.plan_id AND m.source='code' AND m.starts_at IS NOT NULL))
        OR (json_extract(r.rights_json,'$.revokedAt') IS NOT NULL AND
          (json_type(r.rights_json,'$.recovered') IS NOT 'integer' OR json_extract(r.rights_json,'$.recovered')<0
          OR json_type(r.rights_json,'$.removedMs') IS NOT 'integer' OR json_extract(r.rights_json,'$.removedMs')<0))`,
    `SELECT 1 FROM redeem_campaign_claims g JOIN redeem_codes c ON c.code=g.code
      JOIN redeem_campaigns campaign ON campaign.id=g.campaign_id
      WHERE c.campaign_id IS NULL OR c.campaign_id<>g.campaign_id OR campaign.policy<>'once'
      OR NOT EXISTS (SELECT 1 FROM redeem_claims r WHERE r.code=g.code AND r.user_id=g.user_id)`,
    `SELECT 1 FROM redeem_claims r JOIN redeem_codes c ON c.code=r.code
      JOIN redeem_campaigns campaign ON campaign.id=c.campaign_id
      WHERE campaign.policy='once' AND NOT EXISTS (SELECT 1 FROM redeem_campaign_claims g
        WHERE g.campaign_id=campaign.id AND g.code=r.code AND g.user_id=r.user_id)`,
  ],
} satisfies Extension

ALTER TABLE purchase_order ADD COLUMN checkout_id TEXT;
ALTER TABLE purchase_order ADD COLUMN checkout_url TEXT;
ALTER TABLE purchase_order ADD COLUMN mode TEXT;
ALTER TABLE purchase_order ADD COLUMN locale TEXT;
ALTER TABLE purchase_order ADD COLUMN expires_at INTEGER;

CREATE UNIQUE INDEX idx_payment_reference ON purchase_order(provider, provider_reference);
CREATE UNIQUE INDEX idx_current_checkout ON purchase_order(user_id)
  WHERE status='pending' AND product_id='pro-lifetime';

-- D1 在同一条订单更新内发放或撤销该笔权益，重复通知无需补写。
CREATE TRIGGER lifetime_paid AFTER UPDATE OF status ON purchase_order
WHEN NEW.product_id='pro-lifetime' AND NEW.status='paid' AND OLD.status IN ('pending','expired')
BEGIN
  INSERT INTO membership_grant
    (id,user_id,plan,grant_type,status,campaign_id,source,starts_at,created_at,updated_at)
    VALUES(NEW.id,NEW.user_id,'pro','purchase','active',NEW.id,NEW.provider,NEW.updated_at,NEW.updated_at,NEW.updated_at);
END;

CREATE TRIGGER lifetime_refunded AFTER UPDATE OF status ON purchase_order
WHEN NEW.product_id='pro-lifetime' AND NEW.status='refunded' AND OLD.status='paid'
BEGIN
  UPDATE membership_grant SET status='revoked',updated_at=NEW.updated_at
    WHERE id=NEW.id AND user_id=NEW.user_id AND grant_type='purchase';
END;

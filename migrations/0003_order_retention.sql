-- 保留历史订单与渠道交易号。删号时只解除订单归属，不保留可打开的收银台地址。
CREATE TABLE purchase_order_new (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  product_id TEXT NOT NULL,
  billing_type TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL,
  provider TEXT,
  provider_reference TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  checkout_id TEXT,
  checkout_url TEXT,
  mode TEXT,
  locale TEXT,
  expires_at INTEGER
);

INSERT INTO purchase_order_new
  SELECT id,user_id,product_id,billing_type,amount_cents,currency,status,provider,
         provider_reference,created_at,updated_at,checkout_id,
         CASE WHEN status='pending' THEN checkout_url END,mode,locale,expires_at
  FROM purchase_order;
DROP TABLE purchase_order;
ALTER TABLE purchase_order_new RENAME TO purchase_order;
CREATE INDEX idx_purchase_order_user ON purchase_order(user_id, created_at);
CREATE UNIQUE INDEX idx_payment_reference ON purchase_order(provider, provider_reference);
CREATE UNIQUE INDEX idx_current_checkout ON purchase_order(user_id)
  WHERE status IN ('pending','confirming') AND product_id='pro-lifetime';

CREATE TRIGGER detach_deleted_customer AFTER UPDATE OF user_id ON purchase_order
WHEN NEW.user_id IS NULL
BEGIN
  UPDATE purchase_order SET checkout_url=NULL,
    status=CASE WHEN status='pending' THEN 'canceled' ELSE status END
    WHERE id=NEW.id;
END;

-- 关单和异步通知可能交错。已验证的到账仍须记账，已删账号不再获发权益。
CREATE TRIGGER lifetime_paid AFTER UPDATE OF status ON purchase_order
WHEN NEW.user_id IS NOT NULL AND NEW.product_id='pro-lifetime'
 AND NEW.status='paid' AND OLD.status IN ('pending','confirming','expired','canceled')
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

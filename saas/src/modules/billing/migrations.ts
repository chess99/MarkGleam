import type { Extension } from '../../platform/db/migrations.ts'

export default {
  module: 'billing', version: 2, name: '商品与积分',
  upgrades: [{
    module: 'billing', to: 2,
    before: { memberships: ['id','workspace_id','user_id','plan_id','name','credits','expires_at','starts_at','source','created_at'] },
    sql: [{
      // SQLite 不能直接移除 NOT NULL。原样复制历史时间段，包括已撤销的兑换。
      sqlite: [
        `CREATE TABLE memberships_v2 (
          id text NOT NULL PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id),
          user_id text NOT NULL REFERENCES users(id), plan_id text NOT NULL REFERENCES plans(id),
          name text NOT NULL, credits integer NOT NULL, expires_at integer, starts_at integer,
          source text NOT NULL, created_at integer NOT NULL,
          CONSTRAINT membership_lifetime_gift CHECK (expires_at IS NOT NULL OR (source='gift' AND credits=0 AND starts_at IS NOT NULL AND starts_at=created_at))
        )`,
        `INSERT INTO memberships_v2 SELECT id,workspace_id,user_id,plan_id,name,credits,expires_at,starts_at,source,created_at FROM memberships`,
        'DROP TABLE memberships',
        'ALTER TABLE memberships_v2 RENAME TO memberships',
        'CREATE INDEX IF NOT EXISTS "memberships_workspace_created" ON "memberships"("workspace_id", "created_at")',
      ],
      postgres: [
        'ALTER TABLE memberships ALTER COLUMN expires_at DROP NOT NULL',
        `ALTER TABLE memberships ADD CONSTRAINT membership_lifetime_gift CHECK (expires_at IS NOT NULL OR (source='gift' AND credits=0 AND starts_at IS NOT NULL AND starts_at=created_at))`,
      ],
    }, 'CREATE UNIQUE INDEX IF NOT EXISTS "memberships_lifetime" ON "memberships"("workspace_id", "plan_id") WHERE expires_at IS NULL'],
  }],
  derivedTables: ['credit_balances'],
  sqlite: {
    orders_partner_status: `CREATE INDEX IF NOT EXISTS orders_partner_status ON orders(json_extract(commission_json, '$.userId'), status)`,
    wallet_insert: `CREATE TRIGGER IF NOT EXISTS wallet_insert AFTER INSERT ON credit_ledger BEGIN
      INSERT INTO credit_balances(workspace_id,balance) VALUES(NEW.workspace_id,NEW.amount)
      ON CONFLICT(workspace_id) DO UPDATE SET balance=balance+NEW.amount;
    END`,
    wallet_delete: `CREATE TRIGGER IF NOT EXISTS wallet_delete AFTER DELETE ON credit_ledger BEGIN
      UPDATE credit_balances SET balance=balance-OLD.amount WHERE workspace_id=OLD.workspace_id;
    END`,
    wallet_update: `CREATE TRIGGER IF NOT EXISTS wallet_update AFTER UPDATE OF amount, workspace_id ON credit_ledger BEGIN
      UPDATE credit_balances SET balance=balance-OLD.amount WHERE workspace_id=OLD.workspace_id;
      INSERT INTO credit_balances(workspace_id,balance) VALUES(NEW.workspace_id,NEW.amount)
      ON CONFLICT(workspace_id) DO UPDATE SET balance=balance+NEW.amount;
    END`,
  },
  postgres: [
    `CREATE INDEX IF NOT EXISTS orders_partner_status ON orders((commission_json::jsonb ->> 'userId'), status)`,
    `CREATE OR REPLACE FUNCTION sync_wallet_balance() RETURNS trigger LANGUAGE plpgsql AS $wallet$
    BEGIN
      IF TG_OP <> 'INSERT' THEN
        UPDATE credit_balances SET balance=balance-OLD.amount WHERE workspace_id=OLD.workspace_id;
      END IF;
      IF TG_OP <> 'DELETE' THEN
        INSERT INTO credit_balances(workspace_id,balance) VALUES(NEW.workspace_id,NEW.amount)
        ON CONFLICT(workspace_id) DO UPDATE SET balance=credit_balances.balance+NEW.amount;
      END IF;
      RETURN NULL;
    END;
    $wallet$`,
    `CREATE OR REPLACE TRIGGER wallet_change AFTER INSERT OR DELETE OR UPDATE OF amount, workspace_id
      ON credit_ledger FOR EACH ROW EXECUTE FUNCTION sync_wallet_balance()`,
  ],
  invalidReferences: [
    `SELECT 1 FROM trial_invitations t WHERE t.member_days NOT BETWEEN 1 AND 30 OR t.credits<1
      OR (t.status='invited' AND (t.accepted_at IS NOT NULL OR t.revoked_at IS NOT NULL))
      OR (t.status='active' AND (t.accepted_at IS NULL OR t.expires_at IS NULL OR t.revoked_at IS NOT NULL))
      OR (t.status='revoked' AND (t.revoked_at IS NULL OR t.revoked_by IS NULL OR t.recovered IS NULL OR t.recovered<0))
      OR (t.accepted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM credit_batches b
        WHERE b.id=t.id AND b.workspace_id=t.workspace_id AND b.user_id=t.user_id AND b.order_id IS NULL))`,
    'SELECT 1 FROM credit_batches b JOIN orders o ON b.order_id=o.id WHERE b.workspace_id<>o.workspace_id',
    'SELECT 1 FROM orders o JOIN subscriptions s ON o.subscription_id=s.id WHERE s.workspace_id<>o.workspace_id',
    "SELECT 1 FROM orders o WHERE commission_json IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id=json_extract(o.commission_json,'$.userId'))",
  ],
} satisfies Extension

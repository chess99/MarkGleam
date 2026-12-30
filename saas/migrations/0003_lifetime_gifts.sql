INSERT INTO tenon_meta (id, env_mode, schema_version, updated_at) SELECT 2, 'production', 2, 0 WHERE NOT (EXISTS(SELECT 1 FROM tenon_meta WHERE id=1 AND env_mode='production' AND schema_version=2) AND EXISTS(SELECT 1 FROM schema_migrations WHERE id='billing.v1') AND
    NOT EXISTS(SELECT 1 FROM schema_migrations WHERE substr(id,1,length('billing.v'))='billing.v'
      AND (CAST(substr(id,length('billing.v')+1) AS INTEGER)>1
      OR CAST(substr(id,length('billing.v')+1) AS INTEGER)<=0
      OR id<>'billing.v' || CAST(substr(id,length('billing.v')+1) AS INTEGER))) AND (SELECT count(*)=10 AND count(CASE WHEN name IN ('id','workspace_id','user_id','plan_id','name','credits','expires_at','starts_at','source','created_at') THEN 1 END)=10 FROM pragma_table_info('memberships')));
CREATE TABLE memberships_v2 (
          id text NOT NULL PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces(id),
          user_id text NOT NULL REFERENCES users(id), plan_id text NOT NULL REFERENCES plans(id),
          name text NOT NULL, credits integer NOT NULL, expires_at integer, starts_at integer,
          source text NOT NULL, created_at integer NOT NULL,
          CONSTRAINT membership_lifetime_gift CHECK (expires_at IS NOT NULL OR (source='gift' AND credits=0 AND starts_at IS NOT NULL AND starts_at=created_at))
        );
INSERT INTO memberships_v2 SELECT id,workspace_id,user_id,plan_id,name,credits,expires_at,starts_at,source,created_at FROM memberships;
DROP TABLE memberships;
ALTER TABLE memberships_v2 RENAME TO memberships;
CREATE INDEX IF NOT EXISTS "memberships_workspace_created" ON "memberships"("workspace_id", "created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "memberships_lifetime" ON "memberships"("workspace_id", "plan_id") WHERE expires_at IS NULL;
INSERT INTO schema_migrations(id,name,applied_at) VALUES ('billing.v2','billing',unixepoch()*1000);
INSERT INTO tenon_meta (id, env_mode, schema_version, updated_at) SELECT 2, 'production', 2, 0 WHERE NOT (EXISTS(SELECT 1 FROM schema_migrations WHERE id='billing.v2') AND
    NOT EXISTS(SELECT 1 FROM schema_migrations WHERE substr(id,1,length('billing.v'))='billing.v'
      AND (CAST(substr(id,length('billing.v')+1) AS INTEGER)>2
      OR CAST(substr(id,length('billing.v')+1) AS INTEGER)<=0
      OR id<>'billing.v' || CAST(substr(id,length('billing.v')+1) AS INTEGER))) AND (SELECT count(*)=10 AND count(CASE WHEN name IN ('id','workspace_id','user_id','plan_id','name','credits','expires_at','starts_at','source','created_at') THEN 1 END)=10 FROM pragma_table_info('memberships')));

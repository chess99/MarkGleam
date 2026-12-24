// Only run on detection of the retired credential column, in the opener's atomic transaction.
// Business IDs stay stable. No old session or OAuth token is ever copied.
export const priorPasswordColumnLite = "SELECT 1 FROM pragma_table_info('users') WHERE name='password_hash'"
export const priorPasswordColumnPG = "SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='users' AND column_name='password_hash'"
export function priorIdentitySql(pg: boolean) {
  const stamp=pg ? 'to_timestamp(created_at/1000.0)' : 'created_at'
  return [
    `INSERT INTO identity_users(id,name,email,email_verified,image,created_at,updated_at)
      SELECT id,name,email,verified,NULL,${stamp},${stamp} FROM users WHERE 1=1 ON CONFLICT(id) DO NOTHING`,
    `INSERT INTO identity_accounts(id,user_id,provider_id,account_id,password,created_at,updated_at)
      SELECT id,id,'credential',id,password_hash,${stamp},${stamp} FROM users WHERE password_hash IS NOT NULL
      ON CONFLICT(provider_id,account_id) DO NOTHING`,
    'DROP TABLE IF EXISTS sessions', 'ALTER TABLE users DROP COLUMN password_hash',
  ]
}

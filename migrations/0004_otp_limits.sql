CREATE TABLE otp_limit (
  scope TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_otp_limit_expiry ON otp_limit(expires_at);

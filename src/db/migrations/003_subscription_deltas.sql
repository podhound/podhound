ALTER TABLE subscriptions ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscriptions ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;

UPDATE subscriptions
SET updated_at = COALESCE(CAST(strftime('%s', created_at) AS INTEGER), CAST(strftime('%s', 'now') AS INTEGER))
WHERE updated_at = 0;

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_updated ON subscriptions(user_id, updated_at);

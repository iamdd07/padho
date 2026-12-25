-- Padho hardening & scale pass:
-- RBAC (site role + group roles), rate limiting, idempotency, latency metrics

-- Site-level role: 'user' | 'admin' (admins can read /api/admin/metrics)
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
-- Bootstrap existing installs: the earliest account becomes the site admin.
UPDATE users SET role = 'admin' WHERE id = (SELECT MIN(id) FROM users);

-- Group-level role: 'owner' | 'admin' | 'member'
ALTER TABLE group_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member';
UPDATE group_members
SET role = 'owner'
WHERE EXISTS (
  SELECT 1 FROM groups g WHERE g.id = group_members.group_id AND g.owner_id = group_members.user_id
);

-- Fixed-window rate limiting buckets (per IP for auth, per user for writes/ads)
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
CREATE INDEX idx_rate_limits_reset ON rate_limits(reset_at);

-- Idempotency keys for safe retries of mutations
CREATE TABLE idempotency_keys (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE INDEX idx_idempotency_expires ON idempotency_keys(expires_at);

-- Per-minute API latency histograms (millisecond upper-bound buckets) for p50/p95/p99
CREATE TABLE request_metrics (
  minute INTEGER NOT NULL,
  route TEXT NOT NULL,
  status_class TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (minute, route, status_class, bucket)
);
CREATE INDEX idx_request_metrics_minute ON request_metrics(minute);

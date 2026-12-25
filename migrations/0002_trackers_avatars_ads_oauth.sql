-- Padho update: dashboard trackers, avatars + ad coins, rewarded ad sessions, Google OAuth

-- Users: Google identity, coin balance, equipped avatar
ALTER TABLE users ADD COLUMN google_sub TEXT;
ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN coins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX idx_users_google_sub ON users(google_sub);

-- Subjects: optional study goal per subject (every day or every week)
ALTER TABLE subjects ADD COLUMN goal_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subjects ADD COLUMN goal_period TEXT NOT NULL DEFAULT 'day';

-- Custom trackers (habit / revision counters) with signed logs
CREATE TABLE trackers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '🎯',
  color TEXT NOT NULL DEFAULT '#3b82f6',
  goal INTEGER NOT NULL DEFAULT 1,
  step INTEGER NOT NULL DEFAULT 1,
  period TEXT NOT NULL DEFAULT 'day', -- 'day' | 'week' | 'total'
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_trackers_user ON trackers(user_id);

CREATE TABLE tracker_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tracker_id INTEGER NOT NULL REFERENCES trackers(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_key TEXT NOT NULL,
  delta INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_tracker_logs_tracker ON tracker_logs(tracker_id, day_key);
CREATE INDEX idx_tracker_logs_user ON tracker_logs(user_id);

-- Unlocked avatars per user
CREATE TABLE user_avatars (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  avatar_id TEXT NOT NULL,
  unlocked_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, avatar_id)
);

-- Rewarded ad sessions (server verifies watch time before granting a coin / stopping the timer)
CREATE TABLE ad_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL, -- 'stop_timer' | 'avatar'
  provider TEXT NOT NULL DEFAULT 'sim',
  started_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  claimed_at INTEGER,
  reward_coins INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_ad_sessions_user ON ad_sessions(user_id, started_at);

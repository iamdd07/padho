-- Blocked usernames (inappropriate / 18+ words). Signup rejects these usernames.
CREATE TABLE IF NOT EXISTS blocked_usernames (
  name TEXT PRIMARY KEY
);

-- Sensible defaults; admins can extend or replace the list via
-- PUT /api/admin/blocklist (body: { "names": ["..."] }).
INSERT OR IGNORE INTO blocked_usernames (name) VALUES
  ('adult'),
  ('porn'),
  ('xxx'),
  ('nsfw'),
  ('erotic'),
  ('onlyfans'),
  ('hentai');

-- Crew Assigner shared database
-- kv: one row per synced item (a placement, a remark, a history day, the station list, the schedule of the day)
CREATE TABLE IF NOT EXISTS kv (
  k   TEXT PRIMARY KEY,          -- item key, e.g. "as:2026-12-14:lunch:<person id>"
  v   TEXT,                      -- JSON value, NULL when the item was removed
  r   TEXT NOT NULL DEFAULT '',  -- rank: a newer rank always wins (used for the schedule day: its date)
  t   INTEGER NOT NULL,          -- time of the change (ms), newer wins within the same rank
  d   TEXT NOT NULL DEFAULT '',  -- device that made the change
  who TEXT NOT NULL DEFAULT '',  -- name of the sync key that made it
  seq INTEGER NOT NULL           -- server order, for "what changed since"
);
CREATE INDEX IF NOT EXISTS kv_seq ON kv(seq);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, n INTEGER NOT NULL);
INSERT OR IGNORE INTO meta (k, n) VALUES ('seq', 0);
-- sync keys: one per manager or device; revoke to cut access
CREATE TABLE IF NOT EXISTS keys (
  token   TEXT PRIMARY KEY,
  name    TEXT NOT NULL,
  created INTEGER NOT NULL,
  revoked INTEGER
);

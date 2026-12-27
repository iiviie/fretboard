-- Tabs from videos (docs/video-tabs.md). The job itself is a row of `jobs` with kind 'video' and
-- target = videos.id; what only a video has is here. The file is never in `uploads`, so its token
-- can't be used as an audio upload, nor an audio token as a video.

CREATE TABLE videos (
  id TEXT PRIMARY KEY,           -- 32 hex: the link, and the permission to read it (a hash of the sender's key)
  token TEXT UNIQUE NOT NULL,    -- 64 hex: the file in R2, videos/<token>; never shown
  job TEXT UNIQUE,               -- jobs.id; null while the file is still being sent
  sid TEXT,
  uid TEXT,
  addr TEXT,                     -- a keyed hash of the address and the day; null after two days
  name TEXT NOT NULL,
  seconds REAL NOT NULL,         -- the length the page said; with a tab, the one the reader measured
  alone INTEGER NOT NULL,        -- 1: one guitar and nothing else
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  gone_at INTEGER,               -- when the file was removed, or was given up on its way; null: waiting, or being read
  deleted_at INTEGER,            -- when its owner removed it (the row still counts toward their day)
  reader TEXT,                   -- which container claimed it last; null: a runner started by hand
  wall_sec REAL,                 -- what reading it took and cost (its last claim)
  cpu_sec REAL,
  gb_sec REAL,
  disk_gb_sec REAL,
  tab_bytes INTEGER              -- set when it has a tab, in R2 at tabs/<id>.json (a D1 row holds 2 MB at most)
);
CREATE INDEX videos_sid ON videos (sid, created_at);
CREATE INDEX videos_addr ON videos (addr, created_at);
CREATE INDEX videos_created ON videos (created_at);
-- The files there now: waiting, being read, or being sent.
CREATE INDEX videos_here ON videos (created_at) WHERE gone_at IS NULL;

-- What containers used, by calendar month (UTC): worker/budget.ts turns it into dollars.
CREATE TABLE usage (
  month TEXT PRIMARY KEY,        -- 2026-12
  cpu_sec REAL NOT NULL DEFAULT 0,
  gb_sec REAL NOT NULL DEFAULT 0,
  disk_gb_sec REAL NOT NULL DEFAULT 0,
  jobs INTEGER NOT NULL DEFAULT 0
);

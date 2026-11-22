-- Fretboard on Cloudflare: the catalog, what each page plays, tracks, the job queue, users and uploads.
-- See docs/deploy.md. JSON columns hold exactly what the local server would answer.

CREATE TABLE songs (
  id TEXT PRIMARY KEY,
  entry TEXT NOT NULL,        -- entryOf(recipe, report)
  detail TEXT NOT NULL,       -- detailOf(recipe, report)
  track_id TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE plays (
  song_id TEXT NOT NULL,
  key TEXT NOT NULL,          -- chords | tab | tab:<part>
  body TEXT NOT NULL,         -- play()'s answer
  PRIMARY KEY (song_id, key)
);

CREATE TABLE tracks (
  id TEXT PRIMARY KEY,
  info TEXT NOT NULL,         -- TrackInfo
  audio_key TEXT NOT NULL,    -- audio/<track>.<sha256-16>.m4a
  multi_key TEXT,             -- multi/<track>.<sha256-16>.webm
  updated_at INTEGER NOT NULL
);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,         -- request (target = song id) | stems (target = track id)
  target TEXT NOT NULL,
  state TEXT NOT NULL,        -- queued | running | done | failed
  sid TEXT,
  uid TEXT,
  request TEXT,               -- the request's links and upload token (never shown)
  request_key TEXT,
  view TEXT NOT NULL,         -- the Job the page sees, minus request
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  lease_until INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX jobs_state ON jobs (state, created_at);
CREATE INDEX jobs_target ON jobs (target, kind, created_at);
CREATE INDEX jobs_sid ON jobs (sid, created_at);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE NOT NULL,
  email TEXT,
  name TEXT,
  picture TEXT,
  created_at INTEGER NOT NULL,
  last_seen INTEGER
);

CREATE TABLE uploads (
  token TEXT PRIMARY KEY,
  sid TEXT,
  name TEXT,
  bytes INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX uploads_sid ON uploads (sid, created_at);

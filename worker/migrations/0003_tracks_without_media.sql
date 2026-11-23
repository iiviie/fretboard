-- Recordings play from their YouTube video embedded in the page (docs/deploy.md), so the runner no
-- longer uploads a copy of the audio: a track is its info alone, and audio_key may be NULL.
-- SQLite can't drop a NOT NULL in place, so the table is rebuilt with every row kept as it is.

CREATE TABLE tracks_new (
  id TEXT PRIMARY KEY,
  info TEXT NOT NULL,         -- TrackInfo (source.url: the YouTube video the page embeds)
  audio_key TEXT,             -- audio/<track>.<sha256-16>.m4a, or NULL (no media on R2: the norm now)
  multi_key TEXT,             -- multi/<track>.<sha256-16>.webm, or NULL
  updated_at INTEGER NOT NULL
);
INSERT INTO tracks_new (id, info, audio_key, multi_key, updated_at)
  SELECT id, info, audio_key, multi_key, updated_at FROM tracks;
DROP TABLE tracks;
ALTER TABLE tracks_new RENAME TO tracks;

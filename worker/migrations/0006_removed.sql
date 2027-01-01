-- Songs made by ear alone that were taken away (docs/deploy.md, "Any song"): they aren't made again for a visitor.
CREATE TABLE removed (
  song_id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);

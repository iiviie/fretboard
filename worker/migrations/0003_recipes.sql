-- Songs made on a machine that is gone afterwards (docs/deploy.md, "Songs without a Mac").

-- A song's recipe and report (data/songs/<id>.*.json), as the runner that made it wrote them: the
-- next job for the song starts from these, wherever it runs. Never shown to a page. A table of its
-- own, so the catalog's reads never walk over them.
CREATE TABLE recipes (
  song_id TEXT PRIMARY KEY,
  recipe TEXT NOT NULL,
  report TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- How often a runner that was told to stop gave the job back: that isn't a failed try.
ALTER TABLE jobs ADD COLUMN released INTEGER NOT NULL DEFAULT 0;

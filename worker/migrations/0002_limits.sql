-- Limits that hold under parallel requests (docs/deploy.md):
-- an upload's row outlives its file (it still counts toward the session's day), a dismissed request
-- is hidden, not deleted (it still counts too), and the catalog reads request jobs by kind.

-- When the upload's file was removed: the runner used it, or nobody did within a day.
ALTER TABLE uploads ADD COLUMN gone_at INTEGER;

-- When the person who asked took the finished request off their list.
ALTER TABLE jobs ADD COLUMN dismissed_at INTEGER;

CREATE INDEX jobs_kind ON jobs (kind, created_at);

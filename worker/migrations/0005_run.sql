-- Which container took a job last (worker/maker.ts gives each start a name of its own); null for a
-- runner started by hand. Its starter tells one that works from one that never got to a job.
ALTER TABLE jobs ADD COLUMN run TEXT;

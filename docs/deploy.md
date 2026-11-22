# Deploying Fretboard on Cloudflare (free tier)

## Shape

```
browser ──► fretboard.iiviie.dev ── Worker "fretboard" (worker/)
               │  static assets (dist/, free, no Worker call)
               │  /api/*  → Worker: catalog, plays, requests, sessions, proxies
               │             D1 "fretboard"  (songs, plays, tracks, jobs, users, uploads)
               │             R2 "fretboard-media" (uploads/ private by unguessable name)
               │
browser ──► fretboard-media.iiviie.dev ── R2 public custom domain (CDN-cached, immutable keys)
                                          audio/<track>.<sha>.m4a, multi/<track>.<sha>.webm

your Mac ── `npm run runner` ── polls /api/runner/claim, runs the existing pipeline locally
            (yt-dlp, Demucs, librosa: none of it can run on Workers), uploads the result.
```

Why this shape:
- **Nothing heavy runs on Cloudflare.** Every song is processed once, on the machine that already
  runs the pipeline (GPU for Demucs). Cloudflare only stores and serves finished results, which
  fits the free tier: Workers 100k requests/day, D1 5M reads/day, R2 10 GB + zero egress,
  static assets and Turnstile unlimited.
- **The queue is a D1 table with leases**, not Cloudflare Queues: the consumer is outside
  Cloudflare, and the page needs each job's position and progress anyway, so one table gives both.
  A claimed job holds a 10-minute lease the runner renews; a crashed runner's job is claimed again
  when the lease runs out (at most 3 attempts, then it fails with plain words).
- **Every page response is precomputed.** The runner computes exactly what the local server would
  answer (`detailOf`, `play()` for each view and tab part) and uploads it, so the Worker serves
  stored JSON and never re-derives pipeline results.
- **Media on a CDN.** Audio is written to R2 under content-hashed keys with
  `Cache-Control: public, max-age=31536000, immutable` and served from R2's custom domain, so
  plays never touch the Worker and repeat plays come from Cloudflare's cache.
- **Bots:** every `/api/*` call (except the ones listed below) needs a signed "human" cookie that
  a Turnstile check sets once per browser session. Requests and uploads are also limited per
  session per day, and the whole queue has a cap.

## Cloudflare resources

| what | name / id |
|---|---|
| account | `6608a96807afc7d585dc4e86c4b84449` |
| zone | `iiviie.dev` (`ca7d5080a550939f2a7e009408e1b788`); the root is a Vercel site, left alone |
| Worker | `fretboard`, custom domain `fretboard.iiviie.dev` |
| D1 | `fretboard`, `755aa891-2a8c-4fd9-bbad-c8452f57ef66`, binding `DB` |
| R2 | `fretboard-media`, binding `MEDIA`, public custom domain `fretboard-media.iiviie.dev` |
| Turnstile | widget `fretboard`, site key `0x4AAAAAAGNXunyIyYh0ABJn` (managed) |

Worker vars: `MEDIA_BASE=https://fretboard-media.iiviie.dev`, `APP_ORIGIN=https://fretboard.iiviie.dev`,
`TURNSTILE_SITE_KEY`.
Worker secrets: `TURNSTILE_SECRET`, `SESSION_SECRET`, `RUNNER_TOKEN`, optional
`GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` (login is offered only when both are set),
optional `ADMIN_EMAILS` (comma-separated; a signed-in admin may remove songs).

## D1 schema (worker/migrations/0001_init.sql)

```sql
songs   (id TEXT PK, entry TEXT, detail TEXT, track_id TEXT, updated_at INTEGER)
plays   (song_id TEXT, key TEXT, body TEXT, PK(song_id, key))   -- key: chords | tab | tab:<part>
tracks  (id TEXT PK, info TEXT, audio_key TEXT, multi_key TEXT, updated_at INTEGER)
jobs    (id TEXT PK, kind TEXT, target TEXT, state TEXT, sid TEXT, uid TEXT, request TEXT,
         request_key TEXT, view TEXT, created_at INTEGER, started_at INTEGER, ended_at INTEGER,
         lease_until INTEGER, attempts INTEGER DEFAULT 0)
         -- kind: request (target = song id) | stems (target = track id); state: queued|running|done|failed
users   (id TEXT PK, google_sub TEXT UNIQUE, email TEXT, name TEXT, picture TEXT, created_at INTEGER, last_seen INTEGER)
uploads (token TEXT PK, sid TEXT, name TEXT, bytes INTEGER, created_at INTEGER)
```

`entry` is `entryOf(recipe, report)`; `detail` is `detailOf(recipe, report)` (no `job`, no `checks`:
the Worker adds those from `jobs`). `tracks.info` is the local `TrackInfo`. A `plays.body` is
`play()`'s answer, never one with `preparing` in it.

## Public API (same paths and shapes the local dev server answers)

Session (no human cookie needed):
- `GET /api/me` → `{ human, user: {name, email, picture} | null, admin, loginEnabled, turnstileSiteKey }`
- `POST /api/session` `{ token }` → Turnstile siteverify → sets `fb_h` (HttpOnly, Secure, SameSite=Lax,
  no Max-Age: a browser-session cookie; signed payload expires in 12 h) → the `/api/me` answer.
- `GET /api/auth/google?return=/path` → Google; `GET /api/auth/google/callback` → sets `fb_u`
  (30 days, signed `{uid}`) → redirect back. `POST /api/auth/logout` clears `fb_u`.

Needs the human cookie (401 `{ error, verify: true }` otherwise):
- `GET /api/songs` → `{ songs: [entry + {job}], jobs: [jobView] }`. `jobs`: the latest request per
  song that is queued/running (everyone's), or failed for a song not in the catalog (own session's only).
- `GET /api/songs/:id` → `detail + { job, checks }`
- `GET /api/songs/:id/play?view=chords|tab[&part=n]` → the stored play; `track` is overlaid from
  `tracks`: `{ ...info, stemsReady: !!multi_key, audioSrc, multiSrc }` (absolute `MEDIA_BASE` URLs).
- `POST /api/songs` (JSON) → same rules as `server/songs/routes.ts` (validateRequest, existing,
  join same request, 409 different request, queue cap 429) plus at most 5 requests per session per day.
- `POST /api/songs/uploads?name=` (audio/*, ≤ 60 MB) → R2 `uploads/<64-hex token>` →
  `{ upload, name, durationSec: null }`; at most 5 per session per day. The runner probes it.
- `GET /api/songs/jobs/:id` → jobView; `DELETE` → own session's finished job (or admin).
- `DELETE /api/songs/:id` → admin only.
- `GET /api/stems/:track` → `{ state: none|running|ready|error, progress, stems }`;
  `POST /api/stems/:track` → queues a stems job (once).
- `GET /api/audio/:track[/multi]` → 302 to the media URL (compatibility).
- `/api/search`, `/api/tab`, `/api/flat`, `/api/songsterr`, `/api/songsterr/search`, `/api/youtube`
  → the same upstream reads as `server/ug.ts`, shared from `server/sources.ts`, cached with the Cache API.
- `/api/mix/*` → 410: mixes are rendered in the browser.

jobView = the stored `view` (the local `Job` minus `pid` and `request`) + `request` (links only,
`audioUpload: boolean`) + `position` + `song` (id when it is in the catalog, else null).

State-changing requests must come from `APP_ORIGIN` (Origin header), like `refuse()`.

## Runner API (`Authorization: Bearer RUNNER_TOKEN`)

- `POST /api/runner/claim` → `200 { job: { id, kind, target, artist, title, request, view, attempts } }` or `204`.
  Claims the oldest `queued` job, or a `running` one whose lease ran out; lease = now + 10 min.
- `POST /api/runner/jobs/:id/progress` `{ view }` → renews the lease.
- `POST /api/runner/jobs/:id/finish` `{ state: done|failed, view }`.
- `GET /api/runner/uploads/:token` → the file (`x-upload-name` header); `DELETE` removes it.
- `PUT /api/runner/media/<key>` (raw body) → R2, immutable. Keys:
  `audio/<track>.<sha256-16>.m4a`, `multi/<track>.<sha256-16>.webm`.
- `PUT /api/runner/tracks/:id` `{ info, audioKey, multiKey }`.
- `PUT /api/runner/songs/:id` `{ entry, detail, trackId, plays: { [key]: body } }` (replaces all plays).
- `DELETE /api/runner/songs/:id`.
- `GET /api/runner/state` → `{ songs: [{ id, updatedAt }], tracks: [{ id, audioKey, multiKey }] }`.

A daily cron deletes finished jobs older than 14 days and uploads older than 14 days.

## Commands

```
npm run cf:migrate        # apply D1 migrations (remote)
npm run cf:deploy         # build the app and deploy the Worker + assets
npm run runner            # process the queue on this machine (Ctrl-C to stop)
npm run runner -- publish --all   # upload every catalog song in data/songs
```

## Runner (server/cloud/, scripts/runner.ts)

```
npm run runner                        # claim → process → repeat; idle polls every 5 s
npm run runner -- once                # at most one job, then exit
npm run runner -- publish <id>… | --all [--dry]   # --dry: .cache/publish-dry/<id>/{song,track,media}.json, no API calls
npm run runner -- unpublish <id>
npm run runner -- status              # the cloud's songs and tracks vs the local catalog and media keys
```

- **Config:** `FRETBOARD_API` (default `https://fretboard.iiviie.dev`) and `FRETBOARD_RUNNER_TOKEN`, from the
  environment or from `.env.runner` at the repo root (KEY=value lines, gitignored); the environment wins.
  Network errors and 5xx are retried with backoff (1, 2, 4, 8 s); a 4xx never is.
- **One supervisor:** the runner imports `server/songs/routes.ts`, which starts the local job supervisor in
  its process (once per process, `globalThis.__fretboardJobPump`). A dev server running in the same checkout
  has its own; both take `.cache/jobs/pump.lock` for each pass and start a job only when none is running, so
  jobs still run one at a time.
- **A request** becomes a local job with the same id (a cloud id that isn't 16 hex is mapped to a stable 16-hex
  one: sha256 of it) and runs through the local supervisor (`server/songs/worker.ts`). An `audioUpload` is
  downloaded into `.cache/uploads/<token>.<container>` + `<token>.json`, judged with the same ffprobe check
  (`judgeProbe`) as a local upload, and the job finished failed with its words if it isn't usable audio.
  The view (the local `Job` minus `pid` and `request`, `id` = the cloud id) is sent on every change, looked
  at every 2 s, and at least once a minute to renew the lease. When the local job ends: done → publish, then
  `finish(done)` (a request whose notes say "the song keeps what it had" is not published again, unless the
  cloud lacks the song); failed → `finish(failed)`. While it publishes, the view says `running`, "putting the
  song online". The cloud upload is deleted once the job has ended.
- **Restart:** a job claimed again whose local job exists is picked up where it is: queued/running → mirror,
  done → publish + finish, failed → finish failed. A 4xx on progress means the job isn't this runner's any more:
  it is left alone (never finished).
- **A stems job** (`target` = track id): `startStems` here, views `{ state: 'running', progress, text }`, then
  the multi webm (and the m4a, if the cloud lacks that key) uploaded, `PUT tracks/:id` with `multiKey`, and
  `finish(done, { state: 'ready', progress: 1, text: 'ready' })`; a failure: `{ state: 'error', progress, text, error }`.
- **Publish** computes `entryOf`, `detailOf` and routes.ts's `play()` for `chords`, `tab` and `tab:<n>` for every
  part the tab lists (the pinned one included; a tab without a list: its pinned part). A play with `preparing`
  waits for that local build job, then is computed again; one is never uploaded. The mixer's split is made
  first if missing (a failed split: published without `multiKey`, said in the log). Every string is cleared of
  absolute local paths. Media keys: `audio/<track>.<sha256 16 hex>.m4a`, `multi/<track>.<…>.webm`, skipped
  when `/api/runner/state` already lists the key.
- **Sizes** (the 7 catalog songs, Nov 2026): m4a 3.4–10.1 MB, multi webm 22–36 MB, a song's PUT body 3–150 KB.

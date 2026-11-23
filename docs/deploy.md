# Deploying Fretboard on Cloudflare (free tier)

## Shape

```
browser ──► fretboard.iiviie.dev ── Worker "fretboard" (worker/)
               │  static assets (dist/, free, no Worker call)
               │  /api/*  → Worker: catalog, plays, requests, sessions, proxies
               │             D1 "fretboard"  (songs, plays, tracks, jobs, users, uploads)
               │             R2 "fretboard-media" (public; no new media: see below)
               │             R2 "fretboard-uploads" (private: people's uploads, read by the runner)
               │
browser ──► www.youtube.com/embed/<id> ── the song's recording: its YouTube video, embedded (IFrame
                                          API); the chords and tab follow the video's clock

your Mac ── `npm run runner` ── polls /api/runner/claim, runs the existing pipeline locally
            (yt-dlp, Demucs, librosa: none of it can run on Workers), uploads the stored answers
            and the track's info. No audio or stems leave the Mac.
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
- **No served media.** Re-hosting a recording invites copyright claims, so the page plays the
  recording from its YouTube video, embedded, and the site serves no audio and no stems. The
  timing data stays valid because it was measured on that same video's audio (`track.source.url`).
  So a song's recording must be a YouTube video that can be embedded (server/embed.ts: yt-dlp's
  `playable_in_embed` and YouTube's oEmbed, which answers 401/403 for one that can't). A song
  whose recording isn't one (a SoundCloud upload, a dropped file, embedding turned off) goes online
  without a recording and plays with the synth; the request's notes say why. (Until this change
  audio and a 10-channel stems file went to R2 under content-hashed keys; publishing a song again
  takes its old copies off R2.)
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
| R2 | `fretboard-media`, binding `MEDIA`, public custom domain `fretboard-media.iiviie.dev` (every key in it is public) |
| R2 | `fretboard-uploads`, binding `UPLOADS`, private (no public access): uploads only |
| Turnstile | widget `fretboard`, site key `0x4AAAAAAGNXunyIyYh0ABJn` (managed) |

Worker vars: `MEDIA_BASE=https://fretboard-media.iiviie.dev`, `APP_ORIGIN=https://fretboard.iiviie.dev`,
`TURNSTILE_SITE_KEY`.
Worker secrets: `TURNSTILE_SECRET`, `SESSION_SECRET`, `RUNNER_TOKEN`, optional
`GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` (login is offered only when both are set),
optional `ADMIN_EMAILS` (comma-separated; a signed-in admin may remove songs).
Audio uploads are off unless the var `ALLOW_UPLOADS=on` is set: an upload is a stranger's file that the
runner opens with ffmpeg, so they stay off while the runner is a personal machine. When off, /api/me says
`uploads: false`, the request page offers links only, and both upload and request routes refuse a file.

## D1 schema (worker/migrations/0001_init.sql, 0002_limits.sql, 0003_tracks_without_media.sql)

```sql
songs   (id TEXT PK, entry TEXT, detail TEXT, track_id TEXT, updated_at INTEGER)
plays   (song_id TEXT, key TEXT, body TEXT, PK(song_id, key))   -- key: chords | tab | tab:<part>
tracks  (id TEXT PK, info TEXT, audio_key TEXT NULL, multi_key TEXT, updated_at INTEGER)
         -- audio_key / multi_key: NULL now (no media); 0003 rebuilt the table to drop audio_key's NOT NULL
jobs    (id TEXT PK, kind TEXT, target TEXT, state TEXT, sid TEXT, uid TEXT, request TEXT,
         request_key TEXT, view TEXT, created_at INTEGER, started_at INTEGER, ended_at INTEGER,
         lease_until INTEGER, attempts INTEGER DEFAULT 0, dismissed_at INTEGER)
         -- kind: request (target = song id) | stems (target = track id); state: queued|running|done|failed
users   (id TEXT PK, google_sub TEXT UNIQUE, email TEXT, name TEXT, picture TEXT, created_at INTEGER, last_seen INTEGER)
uploads (token TEXT PK, sid TEXT, name TEXT, bytes INTEGER, created_at INTEGER, gone_at INTEGER)
         -- gone_at: the file was removed (used by the runner, or a day unused); the row stays 14 days
```

`entry` is `entryOf(recipe, report)`; `detail` is `detailOf(recipe, report)` (no `job`, no `checks`:
the Worker adds those from `jobs`). `tracks.info` is the local `TrackInfo`. A `plays.body` is
`play()`'s answer, never one with `preparing` in it.

## Public API (same paths and shapes the local dev server answers)

Session (no human cookie needed):
- `GET /api/me` → `{ human, user: {name, email, picture} | null, admin, loginEnabled, turnstileSiteKey }`.
  Always 200 (the page reads a 404 as an older local server). The local dev server answers
  `{ human: true, user: null, admin: true, loginEnabled: false, turnstileSiteKey: null }`.
- `POST /api/session` `{ token }` → Turnstile siteverify (`remoteip` from `CF-Connecting-IP`) → sets
  `fb_h` (HttpOnly, Secure, SameSite=Lax, no Max-Age: a browser-session cookie; signed `{sid, exp}`,
  expiring in 12 h; the sid is kept while the old cookie is still good) → the `/api/me` answer.
  A failed check: 403 `{ error, verify: true }`.
- `GET /api/auth/google?return=/path` → Google (authorization code, `openid email profile`, state in a
  10-minute signed `fb_o` cookie on `/api/auth`); `GET /api/auth/google/callback` → checks the state,
  reads the `id_token` from Google's token endpoint (aud, iss, exp checked) → upserts `users` → sets
  `fb_u` (30 days, signed `{uid, exp}`) → 302 to `APP_ORIGIN` + `return`. `return` is kept as given
  (query and hash too) when it starts with a single `/` (not `//`, not `/\`); else `/`. In the
  Location header anything outside printable ASCII is percent-encoded (existing escapes kept).
  `POST /api/auth/logout` clears `fb_u`. Without both Google secrets these answer 404.

Needs the human cookie (401 `{ error: 'please confirm you’re human first', verify: true }` otherwise):
- `GET /api/songs` → `{ songs: [entry + {job}], jobs: [jobView] }`, songs by artist then title.
  `jobs`: the latest request per song that is queued/running (everyone's), or failed for a song not
  in the catalog (own session's only).
  The query reads only request jobs that are queued/running or failed for this session and are their
  song's latest (index `jobs_kind (kind, created_at)`, migration 0002), not all 14 days of jobs. `job` (here and in the detail) is a pending *request*'s id;
  a stems job is never shown as a song's job.
- `GET /api/songs/:id` → `detail + { job, checks }`
- `GET /api/songs/:id/play?view=chords|tab[&part=n]` → the stored play; `track` is overlaid from
  `tracks`: `{ ...info, stemsReady: false, audioSrc: null, multiSrc: null }`: the page plays
  `info.source.url`, a YouTube video, embedded. A song published without a recording names no
  track, and every play says why (`follow: 'none'`).
  Plays are served as stored text: `job`, `checks` and `track` are appended as extra keys without
  parsing it, so the text may name `track` twice; JSON.parse keeps the last (the overlay).
  `part=<pinned part>` falls back to the `tab` play when no `tab:<n>` is stored for it. Errors in the
  local words: 400 `view is chords or tab` / `part is for the tab` / `part is a whole number, 0 or
  more`; 404 `this tab has no such part` / `this song has no chord sheet` / `this song has no tab`.
- `POST /api/songs` (JSON) → same rules as `server/songs/routes.ts` (validateRequest, existing,
  join same request 202, 409 different request, queue cap 429) plus at most 5 new requests per
  session per 24 h (429 `that’s 5 songs asked for from here today · ask again tomorrow`; joining
  or an existing song doesn't count; a dismissed request still does). The checks are read first for
  their answers and made again by the INSERT itself (`INSERT … SELECT … WHERE NOT EXISTS (a pending
  request for the song) AND (queued jobs) < 8 AND (this session's requests in 24 h) < 5`), so
  parallel requests can't pass them (parallel identical requests make one job, the rest join it);
  when it inserts nothing the queue is read again to answer 202 join / 409 / 429. An `audioUpload` must name an upload whose file is still there
  (`gone_at` null; 400 otherwise). A refresh of an existing song carries the catalog's artist/title.
- `POST /api/songs/uploads?name=` (audio/*, Content-Length required, ≤ 60 MB) → the private
  `UPLOADS` bucket, `uploads/<64-hex token>` (customMetadata `{ name, sid }`; never in the public media bucket) → `{ upload, name, durationSec: null }`;
  The runner probes it. The row is taken first, by one conditional `INSERT … SELECT … WHERE` (this
  session's uploads in 24 h, used ones included, < 5, and the declared bytes of every upload whose
  file is still there + this one ≤ 2 GB), so parallel uploads can't pass either limit; 429 in plain
  words otherwise (`that’s 5 files uploaded from here today · upload again tomorrow` /
  `there’s no room for more uploads right now · try again in a few hours`). Then the file goes to
  R2; if that fails the row is deleted again.
- `GET /api/songs/jobs/:id` → jobView (request jobs only); `DELETE` → own session's finished job
  (or admin; 403 for anyone else, 409 while it runs). Dismissing sets `dismissed_at`: the job is
  hidden everywhere (404 here, not in the catalog's jobs or a song's checks) but kept, so it still
  counts toward the session's day; the sweep deletes it with the other finished jobs.
- `DELETE /api/songs/:id` → admin only (403 otherwise; 409 while a job for it runs). Removes the song
  and its plays; its track and media stay.
- `GET /api/stems/:track` → always `{ state: 'none', progress: 0, stems }` (404 for a track not in
  `tracks`); `POST` → 410 `recordings play from YouTube now · this site doesn’t serve audio`.
- `GET /api/audio/:track[/multi]` → 410 with the same words (links made before this get an answer).
- `/api/search`, `/api/tab`, `/api/flat`, `/api/songsterr`, `/api/songsterr/search`, `/api/youtube`
  → the same upstream reads as `server/ug.ts`, shared from `server/sources.ts`, cached with the Cache API
  (search, YouTube and Songsterr search 1 h; tab, flat, songsterr 24 h; `X-Cache: hit|miss`). Keys
  are normalised so trivial variations share one entry: `/api/tab`'s `url` through `normalizeUgUrl`
  (src/lib/ugUrl.ts), search `page` clamped to 1–50, Songsterr `part` 0–63 or absent (400 otherwise). Flat
  scores and Songsterr parts are passed through as text, never parsed. Only HttpError messages are
  shown; anything else is `Request failed`.
- `GET /api/songsterr/hits?q=` → Songsterr's search hits with each song's parts (names,
  instruments, views), trimmed (`trimHits`): the search page matches its rows with them as
  `/api/related` does. Cached an hour.
- `GET /api/related?artist=&song=` → a song's other views, from `server/related.ts` (shared with
  `server/ug.ts`; the deciding is pure, in `src/lib/related.ts`): `{ v, artist, song, views,
  songsterr, tempo, partial? }`. `views` is UG's best version of each kind (chords, tab, bass,
  ukulele; whole studio versions before live ones and intro/solo pieces), the search page's row
  for the song; `songsterr` the plain Songsterr transcription with its parts, `picks` (lead / rhythm
  / acoustic / guitar / bass → part index) and `machine` (Songsterr's machine transcription: offered
  only when its most opened guitar part has 1,000 views), or null; `tempo` `{ bpm, from:
  songsterr|strumming|text|guess, guess, url?, votes?, halved? }`: Songsterr's marker, else the most
  voted sheet's strumming (a guess under 10 votes), a tempo written in a sheet, else 90 (a guess);
  above ~140 halved when another source says half. Cached a day under the song's normalised names
  (`related?k=v2|artist|song`), only 10 minutes when a source failed (`partial: true`). A miss makes
  at most 6 upstream reads, under about 5 ms of CPU: Songsterr's search, song and one part (only its
  tempo slice parsed), and at most three UG pages: the search (its second page only when the first
  lacks the song's bass or ukulele), then the most voted chord sheets and the tab while no Songsterr
  tempo settles it. 400 without both
  names or with one over 200 characters.
- `/api/mix/*` → 410 `{ error: 'mixes are made in your browser now' }`. Unknown `/api/*` → 404 JSON.

jobView = the stored `view` (the local `Job` minus `pid` and `request`, with the row's `state`,
`startedAt`, `endedAt`) + `request` (links only, `audioUpload: boolean`) + `position` + `song` (id
when it is in the catalog, else null). `position` counts every running job and every older queued
one, stems jobs included (the runner works through one queue).

A JSON body (every JSON route, the runner's included) needs a `Content-Length` (411 otherwise) and
is read only up to its route's limit (413 past it, the stream cancelled), never buffered whole first.

State-changing requests (POST/PUT/DELETE) on the public routes must carry `Origin` equal to
`APP_ORIGIN` (`http://localhost:8787` is also accepted when the request is to localhost, for
`wrangler dev`). Errors are `{ error }` in plain words; a crash is 500 `something went wrong here ·
try again` (logged, never shown).

## Runner API (`Authorization: Bearer RUNNER_TOKEN`)

Compared in constant time; with no `RUNNER_TOKEN` set every runner call is refused (401).

- `POST /api/runner/claim` → `200 { job: { id, kind, target, artist, title, request, view, attempts, leaseUntil } }` or `204`.
  One UPDATE … RETURNING claims the oldest `queued` job, or a `running` one whose lease ran out;
  lease = now + 10 min, `attempts + 1`, the view's state/startedAt (and text `starting`) set. A job
  claimed a 4th time is failed instead (`it was tried three times and couldn’t finish · ask for it
  again`) and the next is claimed. `request` is the full request (`audioUpload` the 64-hex token);
  ids are 16 hex.
- `POST /api/runner/jobs/:id/progress` `{ view, attempts }` → stores the view, renews the lease → `{ ok, leaseUntil }`.
- `POST /api/runner/jobs/:id/finish` `{ state: done|failed, view, attempts }`.
  `attempts` is the claim's (as `claim` answered it): only the current claim may report, so a runner
  whose lease ran out and whose job was claimed again can't renew or finish it. Both UPDATEs carry
  `AND attempts = ?`; 400 without `attempts`, 409 when the job isn't running or was claimed again. The Worker writes the row's id, kind, songId, state,
  createdAt, startedAt (and endedAt on finish) over the view and drops `request` / `pid`.
  A stems job's view carries `progress` and, on failure, `error`.
- `GET /api/runner/uploads/:token` → the file (`x-upload-name` header, URI-encoded); `DELETE` removes
  the object and sets the row's `gone_at` (the row stays: it still counts toward the session's day).
- `PUT /api/runner/tracks/:id` `{ info, audioKey: null, multiKey: null }`: the track's info alone
  (absent keys are null). Nothing on R2 is looked for, and after the upsert the track's previous
  `audio_key` / `multi_key` objects are deleted from R2. Keys are still accepted mid-rollout (a runner
  from before): they must be this track's (`multiKey` only with an `audioKey`) and already in R2 (409
  otherwise).
- `PUT /api/runner/media/<key>`: only for a runner from before (this runner never calls it): raw body
  to R2 under `audio/<track>.<sha256-16>.m4a` or `multi/<track>.<sha256-16>.webm`.
- `PUT /api/runner/songs/:id` `{ entry, detail, trackId, plays: { [key]: body } }` (replaces all plays,
  in one batch). `entry`, `detail` and each play may be an object or that object already as JSON
  text (stored as is: cheaper for the Worker). Play keys: `chords`, `tab`, `tab:<n>`; a play with
  `preparing` in it is refused. Body ≤ 8 MB.
- `DELETE /api/runner/songs/:id`.
- `GET /api/runner/state` → `{ songs: [{ id, updatedAt }], tracks: [{ id, audioKey, multiKey }] }`
  (a key here is an old copy still on R2; publishing the song again takes it off).

A daily cron (`17 3 * * *`) deletes finished jobs (dismissed ones included) that ended more than 14
days ago; removes an upload's file once it has waited a day unused (unless a queued or running request
still names it) and sets its `gone_at`; and deletes upload rows (and any file left) after 14 days.

### Trying it locally (`wrangler dev`)

`.dev.vars` (gitignored) holds test values: `TURNSTILE_SECRET=1x0000000000000000000000000000000AA`
and `TURNSTILE_SITE_KEY=1x00000000000000000000AA` (Cloudflare's always-pass pair),
`SESSION_SECRET`, `RUNNER_TOKEN`, `APP_ORIGIN=http://localhost:8787` and
`MEDIA_BASE=http://localhost:8787/__media`. With `APP_ORIGIN` on localhost the Worker serves R2
objects under `/__media/<key>` (Range included), standing in for R2's public domain; in production
that path is a 404 (as is a key with a malformed %-escape). `wrangler.jsonc`'s `dev.host` keeps requests' localhost URL and Origin
(otherwise wrangler dev rewrites both to the route's host).

```
npm run build && npx wrangler d1 migrations apply fretboard --local && npx wrangler dev
```

## Commands

```
npm run cf:migrate        # apply D1 migrations (remote)
npm run cf:deploy         # build the app and deploy the Worker + assets
npm run runner            # process the queue on this machine (Ctrl-C to stop)
npm run runner -- publish --all   # upload every catalog song in data/songs
```

**Rolling out the YouTube embed (branch `youtube-embed`), in this order:**

1. `npx wrangler d1 migrations list fretboard --remote` (0003 should be the only one pending), then
   `npm run cf:migrate`: 0003 drops `audio_key`'s NOT NULL. The running Worker keeps working on the
   rebuilt table (it always writes a key).
2. `npm run cf:deploy`: the Worker that serves no media and takes `audioKey: null`. Deploying it before
   step 1 would make every track PUT fail (NULL into a NOT NULL column).
3. Stop any old runner, start this one (`npm run runner`). An old runner would still upload media.
4. Optional: `npm run runner -- publish --all` puts every song again with null keys, which takes the old
   audio and stems off R2 (`npm run runner -- status` lists what is left). Wicked Game goes up without
   a recording (it is SoundCloud's), until it is resolved again with its YouTube video.

## Runner (server/cloud/, scripts/runner.ts)

```
npm run runner                        # claim → process → repeat; idle polls every 5 s
npm run runner -- once                # at most one job, then exit
npm run runner -- publish <id>… | --all [--dry]   # --dry: .cache/publish-dry/<id>/{song,track}.json, no API calls
npm run runner -- unpublish <id>
npm run runner -- status              # the cloud's songs vs the local catalog, each recording, old media left on R2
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
- **A stems job** (`target` = track id; none can be queued now, but one queued before may wait): failed at
  once, never run: `{ state: 'error', progress: 0, text, error }` with "the site doesn’t split recordings any
  more: they play from their YouTube video, and no audio is served from here". Demucs stays in
  `server/audio.ts` for the local app's mixer.
- **Publish** computes `entryOf`, `detailOf` and routes.ts's `play()` for `chords`, `tab` and `tab:<n>` for every
  part the tab lists (the pinned one included; a tab without a list: its pinned part). A play with `preparing`
  waits for that local build job, then is computed again; one is never uploaded. Then the recording is
  checked (`checkEmbeddable`, server/embed.ts): an embeddable YouTube video → the song names its track; anything
  else → no track named, every play `{ track: null, sync: null, follow: 'none', why: "this recording can’t be
  played on the site (…) · it plays with the synth" }`, and the request's finished view gets the note "no
  recording on the site: … · it plays with the synth there". YouTube not answering fails the publish (nothing
  half-decided goes up). The track's info goes up either way, with null keys. Every string is cleared of
  absolute local paths. No media is uploaded (the client has no call for it).
- **Sizes**: a song's PUT body 3–150 KB.

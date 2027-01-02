# Deploying Fretboard on Cloudflare (free tier)

## Shape

```
browser ──► fretboard.iiviie.dev ── Worker "fretboard" (worker/)
               │  static assets (dist/, free, no Worker call)
               │  /api/*  → Worker: catalog, plays, requests, sessions, proxies
               │             D1 "fretboard"  (songs, plays, tracks, jobs, users, uploads)
               │             R2 "fretboard-media" (public: finished media only)
               │             R2 "fretboard-uploads" (private: people's uploads, read by the runner)
               │
browser ──► fretboard-media.iiviie.dev ── R2 public custom domain (CDN-cached, immutable keys)
                                          audio/<track>.<sha>.m4a, multi/<track>.<sha>.webm

the runner ─ claims a job from /api/runner/claim, runs the pipeline (yt-dlp, the separator, librosa:
             none of it can run in a Worker) and uploads the result. Either your own machine
             (`npm run runner`), or a container that is started for one job and ends with it
             ("Songs without a Mac").
```

Why this shape:
- **Nothing heavy runs in the Worker.** Every song is processed once, by a runner. The Worker only stores and serves finished results, which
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
- **Videos are the exception to all of this**: they are read on Cloudflare itself, in a container, which needs
  Workers Paid. (Songs can be made that way too, by a Worker of their own: "Songs without a Mac".) That is a second config, `wrangler.video.jsonc`; without it nothing here changes. See "Tabs
  from videos" below.

## Cloudflare resources

| what | name / id |
|---|---|
| account | `6608a96807afc7d585dc4e86c4b84449` |
| zone | `iiviie.dev` (`ca7d5080a550939f2a7e009408e1b788`); the root is a Vercel site, left alone |
| Worker | `fretboard`, custom domain `fretboard.iiviie.dev` |
| D1 | `fretboard`, `755aa891-2a8c-4fd9-bbad-c8452f57ef66`, binding `DB` |
| R2 | `fretboard-media`, binding `MEDIA`, public custom domain `fretboard-media.iiviie.dev` (every key in it is public) |
| R2 | `fretboard-uploads`, binding `UPLOADS`, private (no public access): `uploads/` audio, `videos/` videos while they wait, `tabs/` the tabs read from them |
| Turnstile | widget `fretboard`, site key `0x4AAAAAAGNXunyIyYh0ABJn` (managed) |

Worker vars: `MEDIA_BASE=https://fretboard-media.iiviie.dev`, `APP_ORIGIN=https://fretboard.iiviie.dev`,
`TURNSTILE_SITE_KEY`, and which sites may be asked for tabs: `READ_ULTIMATE_GUITAR=off`, `READ_SONGSTERR=off`,
`READ_FLAT=on`. Only the word `on` switches one on. Ultimate Guitar and Songsterr decline to be read by
programs (docs/sources.md): turn one on only with its permission, in wrangler.jsonc and wrangler.video.jsonc alike
(worker/config.test.ts compares them), then deploy. The runners take it over with their next job.
Worker secrets: `TURNSTILE_SECRET`, `SESSION_SECRET`, `RUNNER_TOKEN`, optional
`GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` (login is offered only when both are set),
optional `ADMIN_EMAILS` (comma-separated; a signed-in admin may remove songs).
Audio uploads are off unless the var `ALLOW_UPLOADS=on` is set: an upload is a stranger's file that the
runner opens with ffmpeg, so they stay off while the runner is a personal machine; the container of
"Songs without a Mac" is made for opening them. When off, /api/me says
`uploads: false`, the request page offers links only, and both upload and request routes refuse a file.

## D1 schema (worker/migrations/0001_init.sql, 0002_limits.sql, 0003_videos.sql, 0004_recipes.sql, 0006_removed.sql)

```sql
songs   (id TEXT PK, entry TEXT, detail TEXT, track_id TEXT, updated_at INTEGER)
plays   (song_id TEXT, key TEXT, body TEXT, PK(song_id, key))   -- key: chords | tab | tab:<part> | ear
tracks  (id TEXT PK, info TEXT, audio_key TEXT, multi_key TEXT, updated_at INTEGER)
jobs    (id TEXT PK, kind TEXT, target TEXT, state TEXT, sid TEXT, uid TEXT, request TEXT,
         request_key TEXT, view TEXT, created_at INTEGER, started_at INTEGER, ended_at INTEGER,
         lease_until INTEGER, attempts INTEGER DEFAULT 0, dismissed_at INTEGER, released INTEGER DEFAULT 0)
         -- kind: request (target = song id) | stems (target = track id) | video (target = videos.id);
         -- state: queued|running|done|failed. Videos wait in a line of their own: they never count in a
         -- song's place or cap, nor songs in theirs
users   (id TEXT PK, google_sub TEXT UNIQUE, email TEXT, name TEXT, picture TEXT, created_at INTEGER, last_seen INTEGER)
uploads (token TEXT PK, sid TEXT, name TEXT, bytes INTEGER, created_at INTEGER, gone_at INTEGER)
         -- gone_at: the file was removed (used by the runner, or a day unused); the row stays 14 days
videos  (id TEXT PK, token TEXT UNIQUE, job TEXT UNIQUE, sid, uid, addr, name, seconds, alone, bytes, created_at,
         gone_at, deleted_at, reader, wall_sec, cpu_sec, gb_sec, disk_gb_sec, tab_bytes)
         -- a video's file is never in `uploads`, so its token is no audio upload, nor the other way round;
         -- addr: a keyed hash of the address and the day, never the address, and gone after two days;
         -- id: the first half of the SHA-256 of the key the page made (docs/video-tabs.md), else random
usage   (month TEXT PK, cpu_sec, gb_sec, disk_gb_sec, jobs)   -- what containers used, by calendar month (UTC):
         -- 2026-12 for videos, songs:2026-12 for songs
recipes (song_id TEXT PK, recipe TEXT, report TEXT, updated_at INTEGER)
         -- the song's data/songs files, for the next job; read only by a runner
removed (song_id TEXT PK, at INTEGER)   -- songs made by ear alone that were taken away ("Any song")
```

`entry` is `entryOf(recipe, report)`; `detail` is `detailOf(recipe, report)` (no `job`, no `checks`:
the Worker adds those from `jobs`). `tracks.info` is the local `TrackInfo`. A `plays.body` is
`play()`'s answer, never one with `preparing` in it. The play `ear` is another thing: the song's chords by ear
(`Ear`, src/lib/ear.ts; docs/sources.md says what they are), with what its tab is made from (`tab`) when there is one, which name the recording they were heard on. It needs no migration.

## Public API (same paths and shapes the local dev server answers)

Session (no human cookie needed):
- `GET /api/me` → `{ human, user: {name, email, picture} | null, admin, loginEnabled, uploads, videos, anySong, hear, refused, turnstileSiteKey }`
  (`videos`: docs/video-tabs.md; `refused`: the sites that aren't read, of `ug`, `songsterr` and `flat`: the pages ask
  nothing of them and say so; `anySong`: "Any song" below; `hear`: the folder of the networks, or null, "Songs from your own files").
  Always 200 (the page reads a 404 as an older local server). The local dev server answers
  `{ human: true, user: null, admin: true, loginEnabled: false, refused, turnstileSiteKey: null }`.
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
  `tracks`: `{ ...info, stemsReady: !!multi_key, audioSrc, multiSrc }` (absolute `MEDIA_BASE` URLs).
  Plays are served as stored text: `job`, `checks` and `track` are appended as extra keys without
  parsing it, so the text may name `track` twice; JSON.parse keeps the last (the overlay).
  With `view=chords` the song's chords by ear come along as `ear`, when it has them and plays the recording they were heard on;
  the song's entry in `GET /api/songs` then says `ear: true`, and `earTab: true` when a tab was made from them. The page reads them only while its sheet's site is off.
  `view=ear` → `{ recording, provenance?, offPitch?, sync: null, follow: 'none', why: null, track, ear }`: the chords by ear of any song that has them,
  404 for one that hasn't. It is the one play of a song with no sheet and no tab.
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
- `GET /api/guess?q=` → `{ songs: [{ artist, title, seconds, words }] }`: the likeliest three songs these words mean, from LRCLIB's search (open to
  programs; asked as `Fretboard/1.0`, three times at most) and a list of well-known songs that comes with the Worker (worker/knownSongs.ts; [sources.md](sources.md), "Which song is meant"). None of the songs' words are in the answer or the cache. Kept a day, an empty one an hour. 404 while `ANY_SONG` is off.
- `GET /api/stems/:track` → `{ state: none|running|ready|error, progress, stems }`, plus
  `multiSrc` (absolute) when ready. Ready when `tracks.multi_key` is set; else the latest stems
  job: queued → running 0, running → its view's `progress`, failed → error with its view's `error`.
  `POST /api/stems/:track` → queues a stems job (once; a failed one again), answers the status;
  429 after 5 splits asked for by one session in a day, or 2 of this track that failed in one;
  404 for a track not in `tracks`; the queue cap applies.
- `GET /api/audio/:track[/multi]` → 302 to the media URL (compatibility; any query is ignored).
- `/api/search`, `/api/tab`, `/api/flat`, `/api/songsterr`, `/api/songsterr/search`, `/api/youtube`
  → the same upstream reads as `server/ug.ts`, shared from `server/sources.ts`, cached with the Cache API
  (search, YouTube and Songsterr search 1 h; tab, flat, songsterr 24 h; `X-Cache: hit|miss`). Keys
  are normalised so trivial variations share one entry: `/api/tab`'s `url` through `normalizeUgUrl`
  (src/lib/ugUrl.ts), search `page` clamped to 1–50, Songsterr `part` 0–63 or absent (400 otherwise). Flat
  scores and Songsterr parts are passed through as text, never parsed. Only HttpError messages are
  shown; anything else is `Request failed`.
  A site that is switched off, or that says no itself, is 403 `{ error, refused: "ug" | "songsterr" | "flat" }`
  (flat.io's own no is a private score: 403 without `refused`). Off is answered before the cache is
  looked in, so a copy from when the site was read isn't served either. This holds for
  `/api/songsterr/hits` too; `/api/related` leaves out the sites that are off, and has them in its key.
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
- `/api/videos*` → docs/video-tabs.md.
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

Compared in constant time; with no `RUNNER_TOKEN` set every runner call is refused (401). A container that reads
videos has a pass instead, signed with `RUNNER_TOKEN` and good for 12 hours: it opens `claim`, `progress`, `finish`
and `uploads` for the videos it claimed, and nothing of the catalog (worker/guard.ts).

- `GET /api/runner/version` → `{ api: 3, sites: { ug, songsterr, flat }, ear: true }`: what this API can do, and which sites may be asked for tabs (booleans). A runner asks before its first claim
  and doesn't start on an older site (which answers 404), nor on one whose database lacks a migration
  (503, in words). Raise `RUNNER_API` in worker/runner.ts and server/cloud/client.ts together when a
  runner needs something new.
- `POST /api/runner/claim[?kinds=request,stems,video][&sites=1][&ear=1][&run=<name>]` (without `kinds`: songs only, `request` and `stems`; `run`: the container that asks, kept in `jobs.run`) → `200 { job: { id, kind, target, artist, title, request, view, attempts, leaseUntil }, sites }` or `204`.
  `sites=1` says that this runner asks only the sites it is told it may (`sites`, as in `version`). One that doesn't say it is older
  than that and would ask every site, so it gets stems jobs and no `request`: **update the runner with the site**.
  `ear=1` says that it can make a song by ear alone (`request.ear`, "Any song"): one that doesn't say so gets none of those.
  One UPDATE … RETURNING claims the oldest `queued` job, or a `running` one whose lease ran out;
  lease = now + 10 min, `attempts + 1`, the view's state/startedAt (and text `starting`) set. A job
  claimed a 4th time (give-backs aside, below) is failed instead (`it was tried three times and
  couldn’t finish · ask for it again`) and the next is claimed. A job waits while another with the
  same target runs under a live lease, so runners side by side never work on one song at once. `request` is the full request (`audioUpload` the 64-hex token);
  ids are 16 hex.
- `POST /api/runner/jobs/:id/progress` `{ view, attempts }` → stores the view, renews the lease → `{ ok, leaseUntil }`.
- `POST /api/runner/jobs/:id/finish` `{ state: done|failed, view, attempts }`.
  `attempts` is the claim's (as `claim` answered it): only the current claim may report, so a runner
  whose lease ran out and whose job was claimed again can't renew or finish it, nor put its song online (412, below). Both UPDATEs carry
  `AND attempts = ?`; 400 without `attempts`, 409 when the job isn't running or was claimed again. The Worker writes the row's id, kind, songId, state,
  createdAt, startedAt (and endedAt on finish) over the view and drops `request` / `pid`.
  A stems job's view carries `progress` and, on failure, `error`.
- `POST /api/runner/jobs/:id/release` `{ attempts, tried? }`: the claim gives its job back → queued
  again, in its old place, free at once. Its runner was told to stop: the first 3 give-backs of a job
  don't count as tries (`jobs.released`). With `tried: true` (the result was made, and couldn't be
  sent here for minutes) it counts as one. 409 as above.
- `GET /api/runner/uploads/:token` → the file (`x-upload-name` header, URI-encoded); `DELETE` removes
  the object and sets the row's `gone_at` (the row stays: it still counts toward the session's day).
- `PUT /api/runner/media/<key>` (raw body, Content-Length required, ≤ 100 MB) → R2 with
  `Content-Type` by extension (audio/mp4, audio/webm) and `Cache-Control: public, max-age=31536000,
  immutable`. Keys: `audio/<track>.<sha256-16>.m4a`, `multi/<track>.<sha256-16>.webm`.
  `GET` of the same address reads the file back.
- `GET /api/runner/tracks/:id` → `{ track: { id, info, audioKey, multiKey } }`, or 404.
- `PUT /api/runner/tracks/:id` `{ info, audioKey, multiKey, claim? }`: keys must be this track's, and the
  objects must already be in R2 (409 otherwise). After the upsert, the track's previous
  `audio_key` / `multi_key` objects are deleted from R2 when they changed (keys are per track).
- `GET /api/runner/songs/:id` → `{ id, updatedAt, builtAt, recipe, report, track }`, or 404. `recipe` and
  `report` are null for a song put online before 0004, or by an older runner or site since; `builtAt` is there all the same.
- `PUT /api/runner/songs/:id` `{ entry, detail, trackId, track?, plays: { [key]: body }, ear?, recipe?, report?, claim? | unlessBuiltAfter? }`
  (replaces all plays and the recipe and report, and with `track` (as above) its track, in one batch: a page never has one
  recording under the times of another; without recipe and report, none are kept: older ones would describe another result).
  Both PUTs are for somebody: `claim` `{ id, attempts }` is the job they are made under, and `unlessBuiltAfter` the `builtAt` of a
  song put there by hand. When the job is another claim's by now, or the song online was built later, nothing is written and the answer is 412:
  a runner that slept past its lease can't put its song over the next one's. Without either they always write. `entry`, `detail` and each play may be an object or that object already as JSON
  text (stored as is: cheaper for the Worker). Play keys: `chords`, `tab`, `tab:<n>`; a play with
  `preparing` in it is refused. Body ≤ 8 MB.
  `ear` (an `Ear`, read field by field: 400) comes with the `track` it was heard on (412 when it names another recording), for a song that has nothing else.
  Otherwise the play `ear` isn't one of them: it stays when the song is put there again, and goes when its recording changes.
- `DELETE /api/runner/songs/:id`.
- `PUT | DELETE /api/runner/songs/:id/words` `{ audio, lyricSync }`: where the song's words belong on that recording, into the stored answers of its tabs and nothing else of it.
- `GET | PUT | DELETE /api/runner/songs/:id/ear`: the song's chords by ear, and nothing else of it (its `updatedAt` stays too).
  GET → `{ audio, chords, ear }`: the recording the song plays, whether it has a page for chords, and what is there now or null. PUT takes an `Ear`, reads it
  field by field and stores only what it knows: 400 with what is wrong, 409 for a song without that page (one with no views at all needs none), 412 when it was heard on another recording. DELETE takes it back.
- `GET /api/runner/state` → `{ songs: [{ id, updatedAt }], tracks: [{ id, audioKey, multiKey }] }`.

A daily cron (`17 3 * * *`) deletes finished jobs (dismissed ones included) that ended more than 14
days ago; removes an upload's file once it has waited a day unused (unless a queued or running request
still names it) and sets its `gone_at`; and deletes upload rows (and any file left) after 14 days.
The same cron removes the address hashes of videos older than two days, ends a video nobody read within a day, removes any video file left in the bucket for two days, tabs
after 180 days and the rows of failed or removed videos after 14 (worker/videos.ts, `sweepVideos`).

### Any song (the var `ANY_SONG`)

Off unless it says `on`. On, and while neither Ultimate Guitar nor Songsterr is read, a song is taken by its artist and title alone, and gets a page of
chords by ear over its words, and one of a tab made from those: nobody's sheet, nobody's tab. **Turn it on only where the container of "Songs without a Mac" runs** (`MAKE_SONGS`), with an image that
claims `ear=1`: otherwise such requests wait for ever. That takes `NEW_SONGS_BY_EAR` = `on` in wrangler.songs.jsonc, first; the starter hands it to its containers, and
while it is off starts none for such a song. How the song is made, and how good it gets: [song-pipeline.md](song-pipeline.md), "A song by ear alone". Turned off again, no new ones are taken; those asked for are still made, those made stay.

- **Asking.** `POST /api/songs` with no `chordsUrl` and no `tabUrl`. The Worker marks the request `ear: true` (a visitor can't), tidies the names
  (src/lib/guess.ts: "Wonderwall - Remastered 2014" is "Wonderwall"), and the rest is as for any request: one job a song, five a day for a session, eight waiting.
  Asked for by its names while it is being made, it is joined, whatever recording it was first asked for with.
  A flat.io link makes it an ordinary request.
- **The page** is `#/chords/<song id>` from the moment it is asked for: its place in the queue, its stages (`reference`, `recording`, `stems`, `chords`, `tab`, `words`),
  why it couldn't be made and what to do, then the chords. Its tab is at `#/tab/<song id>`. In `GET /api/songs` it is an entry with `views: []`, `ear: true` and, with a tab, `earTab: true`;
  the app gives it its two views (src/lib/songs.ts `withEar`), so that lists, search and removal treat it as any other. A tab from a site added later
  stands beside them; a chord sheet takes the chords' place.
- **Its recording** (`audioUrl`, `audioUpload` or `refresh`, whatever else the request brings) is only for the session whose request by ear was the last to end
  well, or an admin: nothing would tell a worse recording from the one it has. A request that failed, or that was for a tab, gives no such say. Once it has a tab too, only an admin may.
- **A tab alone** may come from anybody. It is kept if it lines up with the recording the song has (`keepsOld`); if not, the song stays as it is.
- **What the first visitor gives is what everybody gets.** A link is checked for its name (it has to be the song's) and length, a file for its length only, what was played to the microphone for neither ([song-pipeline.md](song-pipeline.md)); a link's recording becomes the
  song's public one, and where the song's words were found in it another visitor can't put it right: an admin can.
- **The visitor gives the song** (src/components/GiveSound.tsx), while uploads are on: on its page while it waits (who asked for it) or when no recording was found, they play it to the page's microphone
  or choose a file. It goes the way of any upload (five a day, 60 MB, private bucket, a token for a name) and the request names it: `audioUpload`, and `take: true` for the microphone's. A song of theirs that still waits keeps
  its place in the line and gets the file; one that is being made doesn't (409). The microphone's take is cut to the song and raised in the browser, and refused there under a minute, silent or crackling (src/lib/roomTake.ts).
- **Its sound is not put online.** A song made by ear from a visitor's own file has `notKept: { of, take? }` in its track (server/cloud/publish.ts `soundOf`): `of` is the sha256 of the file, `audioKey` names what was heard and
  nothing is stored there, `audioSrc` is null, and the mixer can't split it. The runner deletes the upload, its own copies and the parts when the job ends, whatever became of it; what the visitor called the file is not kept either.
  The visitor's browser has a copy (IndexedDB, src/lib/ownSound.ts) and plays that; anybody else hears the page's own guitar, and is told why. To line up a tab with such a song, or make it again, a recording has to be given.
  This is for songs by ear alone. A file given together with a flat.io link still becomes the song's public recording.
- **Nobody checked that it is that song**, when none of its timed words were found in such a file, or in a link that isn't the artist's own upload (`givenBy`): its entry says `unproved: true`. It is in no list but that of the browser that gave it, both its pages say so,
  and anybody who asks for the song by name has it looked for anew.
- **Taken away**, by an admin (or `DELETE /api/runner/songs/:id`), such a song goes whole: its chords, its recording and the mixer's file leave the bucket (a cache in front of it may
  hold them for a while: clear it in Cloudflare if that matters), and its id goes to the table `removed` (migration 0006), so that it isn't made again for a visitor; an admin may.
  Its id goes there under each of its people too ("Praagya", "Jvstsayin", both), and the search doesn't offer it. Another spelling is another id. A song with a chord sheet is taken away as before: its recording stays.

- **What nothing makes ends by itself**: the daily sweep fails a request by ear that has waited three days, or an hour while `ANY_SONG` is off. A title made of signs alone ("???") isn't taken: all of those would be one song.
- **The privacy page** tells of the microphone, of songs by ear and of LRCLIB's search only while `ANY_SONG` is on (worker/guess.ts `privacyPage`): so the Worker answers for that page, and for no other.
- **Most names alone will not be enough.** YouTube refuses servers, and SoundCloud seldom has the song as released
  ([song-pipeline.md](song-pipeline.md) has a count). The job then ends within a minute or two, costs under a cent, and asks for a link or a file;
  a file is the one thing that always works, so turn `ALLOW_UPLOADS` on with this.
- **A tab that can't be read** leads to these chords as it does for any song: by an Ultimate Guitar address, which names its song, and by a Songsterr link
  pasted into a search field (its own page knows only a number). A tab the visitor adds to such a song has the song's recording beside it.
- **Ten songs typed and made, one of each kind**, 2027-01-02: [sources.md](sources.md), "Counted a third time".
- **Walked whole on one machine** (2027-01-01: `wrangler dev` with the switch on, the real runner, five songs asked for on the pages): three from a file, two by their names alone,
  3 to 6 minutes each on an M1 Pro; on 2027-01-02 again with the rules as they are, and beside them a riff song (refused by the limit of that day; it would be shown as unsure now), another song's file under a
  wrong name (refused by its length), a stranger's tab for one of the five (kept out, its chords stayed) and two songs taken away (their recordings with them). With the switch off again they stay and play, and no new one is taken. The container has made none yet.
- **On a machine of one's own**, for a local queue: `uv run --no-project --python 3.11 --with-requirements scripts/ear/requirements-models.txt python scripts/ear/models.py .cache/ear-models`
  once, then the runner with `NEW_SONGS_BY_EAR=on`.

### Songs from your own files (the vars `HEAR_FILES` and `EAR_NETS`)

A visitor gives a sound file of their own, on home's search, the search page, the add page or `#/hear`; their browser works out its chords and a tab, and keeps both with the file ([song-pipeline.md](song-pipeline.md), "In the browser").
Nothing of it reaches the Worker but the question for its words (`/api/lyrics`, as for any song). It is on since 2027-01-02. How it was switched on:

1. **The four files.** Have them in one folder (they are never in this repo; `song-pipeline.md`, "Putting the networks somewhere", says how they are made). They have to be these to the byte: the browser takes no other, and then tells the visitor that the program couldn't be fetched.

   | file | bytes | sha256 |
   |---|---|---|
   | `btc.half.onnx` | 7226752 | `69ad5c75f8d7f6ba5fc314331c948e21b32dda40da85d6b559dab8b01e5d3a07` |
   | `two.half.onnx` | 5078804 | `1192b0b72d10ee4b5bf8eb21a215b6ef69f6a7b861b42d2ace9b30917bb279a4` |
   | `beats_small0.half.onnx` | 5238558 | `a0f899af34bd66a840d395b52e791da25cb97413206dde6dfd026935708d484d` |
   | `notes.half.onnx` | 160575 | `ac75a7b834a1b4206eb927efb4537660823d5dd9922d8d6efba114fc1fa790b6` |

   `shasum -a 256 *.half.onnx` must say the same. Made anew, `beats_small0` may come out with other bytes: then its line in `src/lib/hear/models.ts` and this table change with it (the test of both says so).
2. **Put them in the media bucket**, under `ear-nets/`, from that folder (17.7 MB in all):

   ```
   for f in btc two beats_small0 notes; do
     npx wrangler r2 object put fretboard-media/ear-nets/$f.half.onnx --file $f.half.onnx --remote \
       --content-type application/octet-stream --cache-control "public, max-age=31536000, immutable"
   done
   ```

   The page asks for each with `?v=<the start of its sha256>`, so a later file is never mistaken for this one.
3. **See that the page may read them.** The bucket answered `access-control-allow-origin: https://fretboard.iiviie.dev` on 2027-01-02, so there should be nothing to set (`wrangler r2 bucket cors set` replaces every rule there is: list them first). All four have to answer 200, with that header and the right length:

   ```
   for f in btc two beats_small0 notes; do
     curl -sI -H "Origin: https://fretboard.iiviie.dev" https://fretboard-media.iiviie.dev/ear-nets/$f.half.onnx | grep -iE "^HTTP|allow-origin|content-length"
   done
   ```
4. **The switch**, in `wrangler.jsonc` and `wrangler.video.jsonc` alike (a test fails where they differ):

   ```
   "HEAR_FILES": "on",
   "EAR_NETS": "https://fretboard-media.iiviie.dev/ear-nets/"
   ```

   The address needs its last slash; without one, or with anything that is no address of a folder, it counts as none, and nothing shows. Then the tests and `npm run cf:deploy`. No migration, no secret.
5. **Look at it**: `/api/me` has the address in `hear`; `/privacy` has "Songs from your own files"; `#/hear` takes a song, on a computer and **on a real iPhone and a real Android phone**, which nobody has tried. (Safari of iOS 18.6 in the simulator on an M1 Pro: 3:06 of music in about 33 s, 6:28 in about 56 s, the page at 0.9 GB at most. A phone is slower, and may allow less.) A phone that closes the page over a long song: lower `LONGEST_PHONE` in `src/lib/hear/line.ts`.

To switch it off, set `HEAR_FILES` to `off` and deploy. The privacy page then leaves its part on this out, though visitors may still have songs in their browsers; the add page and `#/hear` still let them remove those.

`/api/me` then says the address in `hear`, the links show, and the privacy page has its part on it. Off again, no new file is taken; what visitors have stays theirs, and opens.
onnxruntime's two programs (14.2 and 17.1 MiB) are in `dist/assets` from the build on, switch or no switch; nobody fetches them before hearing a song. The local server reads the same two names from its environment.

### Old hits (nothing to switch on)

1270 songs whose chords people wrote down ([sources.md](sources.md), "Old hits") are plain files of the site: `public/old-hits/<song>.json` (about 1.5 KB each, 1.8 MB in all) and `index.json` (103 KB, 38 KB packed). They are served
as static assets, so the Worker doesn't run for them and they cost none of its requests, time or D1. The index is fetched when somebody first types a search, a song's file when its page opens. Words from LRCLIB are the one thing asked of the Worker
(`/api/lyrics`, as for every song); the lead sheets have theirs in the file. A name that isn't in the index is "no such song"; an index or a file that can't be fetched is said to be that, with "try again". They go out with the next `cf:deploy` and need no migration, secret or switch of their own
(the branch they came on holds migration 0006, which `cf:deploy` asks for: `npm run cf:migrate` first).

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
npm run cf:migrate        # apply D1 migrations (remote); before the deploy that needs them
npm run cf:deploy         # build the app and deploy the Worker + assets
npm run cf:deploy:video   # the same with the container that reads videos (Workers Paid; see below)
npm run cf:deploy:songs   # the Worker that starts a container for each song (Workers Paid; "Songs without a Mac")
npm run cf:migrated       # does the live database have every migration? The three deploys ask first, and stop if not
npm run runner            # process the queue on this machine (Ctrl-C to stop)
npm run runner -- publish --all   # upload every catalog song in data/songs
```

## Tabs from videos (Workers Paid)

`wrangler.video.jsonc` is `wrangler.jsonc` plus the container, the Durable Object `VideoReader` that starts it
(worker/reader.ts), a cron every 5 minutes and the vars that switch it on; `worker/config.test.ts` fails when the
two differ in anything else. On the free plan a deploy with `containers` fails, so the usual config has none of it.

Once the account is on Workers Paid:

```
npm run cf:migrate                                       # 0003_videos.sql
docker build --platform linux/amd64 -t video-reader:1 <the reader's folder>
npx wrangler containers push video-reader:1              # to registry.cloudflare.com/<account>/video-reader
docker image inspect --format '{{join .RepoDigests "\n"}}' registry.cloudflare.com/6608a96807afc7d585dc4e86c4b84449/video-reader:1
# put that @sha256:… into wrangler.video.jsonc (containers → images → reader; the zeros there never deploy)
npx wrangler deploy --dry-run -c wrangler.video.jsonc
npm run cf:deploy:video
```

Without Docker (or with a VPN that Docker can't get through): video2tab's `x86` run on GitHub, started with `keep`, leaves
the built image as the artifact `video-reader`. `scripts/push-image.sh video-reader.tar.gz video-reader:1` sends it and
prints the name with its digest. Tried with the real image against a registry on this Mac, not yet against Cloudflare's.

From then on every deploy is `cf:deploy:video`: the plain one would take the container's binding and the switch
away, or be refused because the config doesn't name a Durable Object that exists. To stop videos, set `ALLOW_VIDEOS` to `off` there and deploy: nothing is taken, no
container is started, and what waits is told so within a day.

- **When it runs.** A sent video wakes as many `VideoReader` objects as there are videos, up to `VIDEO_READERS` (2:
  each reads one at a time, two cost the same as one). Each starts its container, looks at it once a minute, and
  adds the whole time it ran to the month. The container leaves by itself after 20 s without work.
- **When it dies.** Its video goes back in the line at once (its lease needn't run out), behind those already waiting,
  and a container is started again: at once after a good run; after a minute when it died on a video (that one has two
  tries, and the others mustn't wait for what it did); after 1, 2, 4 … 60 minutes when it never took one, so a broken
  image can't run up a bill. One that says nothing for a whole lease (10 min), keeps one video for over 15 minutes, or stays with
  nothing to do for 3, is stopped. The cron finds a video nobody is reading. Should the object itself vanish,
  Cloudflare stops the container after 5 minutes.
- **Vars** (all optional but the first; defaults in worker/videoLimits.ts): `ALLOW_VIDEOS`, `VIDEO_BUDGET_USD`,
  `VIDEO_READERS`, `READER_VCPU` / `READER_MEM_MIB` / `READER_DISK_MB` (4 / 8192 / 10000: memory and disk are billed
  for all the time it runs, CPU as it is used), `VIDEO_MAX_MB`, `VIDEO_MAX_SEC`, `VIDEOS_PER_DAY`,
  `VIDEOS_PER_DAY_ADDRESS`, `VIDEOS_PER_DAY_ALL`.
- **Trying it locally** without a container: `npx wrangler dev -c wrangler.video.jsonc --enable-containers=false`, and a
  reader started by hand with `FRETBOARD_API=http://localhost:8787` and the runner's token from `.dev.vars`.
- **Open:** the container can reach all of the Internet, because it has to reach the Worker. Cloudflare can shut
  everything else (`enableInternet: false` with an outbound intercept for the Worker's host), which would also keep
  the pass out of the container. Worth doing once it can be tried on the paid plan. The `durable_object` scheduling
  policy is a public beta (the older one is deprecated).

## Runner (server/cloud/, scripts/runner.ts)

```
npm run runner                        # claim → process → repeat; idle polls every 5 s
npm run runner -- once                # at most one job, then exit with a code ("Songs without a Mac")
npm run runner -- publish <id>… | --all [--dry] [--force]
                                      # a song that was built later online is skipped, and said so; --force replaces it
                                      # --dry: .cache/publish-dry/<id>/{song,track,media}.json, no API calls
npm run runner -- unpublish <id>
npm run runner -- ear <folder | song.json>… [--dry] [--out <folder>]
                                      # chords by ear, for songs that are online already ("Chords by ear")
npm run runner -- ear --off <id>… | --all [--dry]
npm run runner -- ear-tabs <folder | song.json>… [--dry]
                                      # the tabs made from those chords, beside them ("Tabs from chords by ear")
npm run runner -- ear-tabs --off <id>… | --all [--dry]
npm run runner -- status              # the cloud's songs and tracks vs the local catalog and media keys
```

- **Config:** `FRETBOARD_API` (default `https://fretboard.iiviie.dev`) and `FRETBOARD_RUNNER_TOKEN`, from the
  environment or from `.env.runner` at the repo root (KEY=value lines, gitignored); the environment wins.
  Network errors and 5xx are retried with backoff (1, 2, 4, 8 s); a 4xx never is.
- **While it holds a job** it goes on trying for 8 minutes (a wait of 30 s at most between tries), less than
  the lease: what it has made was paid for. If the site still can't be reached the job goes back to the queue, or its lease
  runs out; it is never failed for that. Once the result is online, only `done` is ever said of it.
- **It checks the site first** (`GET /api/runner/version`), and again after any trouble with it, and stops with words on one older than itself;
  a job it held then is left to its lease. The answer, and every job's, says which sites may be asked for tabs; the runner sets
  `READ_*` from it, over its own environment. A runner from before that gets no song requests, only stems. **Rolling the site back** therefore stops the runner: start the one of that older version (its
  checkout) until the site goes forward again.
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
  song online". The cloud upload is deleted once the queue knows that the job has ended.
- **What an earlier job left:** before a request is worked on, the song's recipe and report are taken
  from the cloud when they aren't in data/songs, or are older there (by the report's `builtAt`), and
  its recording from R2 when it isn't in .cache/audio with the sha256 the recipe pins (checked against
  the hash in the media key). A stems job gets its recording the same way, unless this machine has the song, no older than the one online,
  with another recording that its own recipe pins: then the job is refused, in words, and nothing here is replaced. So any machine can do any
  job. A song that is online without its recipe, and isn't here either, isn't changed: the request
  fails and says so (`npm run runner -- publish --all`, once, on the machine that has data/songs,
  puts every recipe online).
- **Restart:** a job claimed again whose local job exists is picked up where it is: queued/running → mirror,
  done → publish + finish, failed → finish failed. A 4xx on progress, or a 412 on the song itself, means the job isn't
  this runner's any more: it is left alone (never finished), and nothing of it goes online.
- **A stems job** (`target` = track id): `startStems` here, views `{ state: 'running', progress, text }`, then
  the multi webm (and the m4a, if the cloud lacks that key) uploaded, `PUT tracks/:id` with `multiKey`, and
  `finish(done, { state: 'ready', progress: 1, text: 'ready' })`; a failure: `{ state: 'error', progress, text, error }`.
- **Publish** computes `entryOf`, `detailOf` and routes.ts's `play()` for `chords`, `tab` and `tab:<n>` for every
  part the tab lists (the pinned one included; a tab without a list: its pinned part). A play with `preparing`
  waits for that local build job, then is computed again; one is never uploaded. The mixer's split is made
  first if missing (a failed split: published without `multiKey`, said in the log, unless the track online is of the same recording and has one: it keeps it). Every string is cleared of
  absolute local paths. Media keys: `audio/<track>.<sha256 16 hex>.m4a`, `multi/<track>.<…>.webm`, skipped
  when the track online already names the key. The song's recipe and report go up with it.
- **Chords by ear** (server/cloud/ear.ts). Deploy the Worker first: an older one answers 404. Then
  `npm run runner -- ear <folder> --dry`, read it, and the same without `--dry`. A file is what the listener wrote for one song, named after the song's id;
  beside a `SHA256.txt` it has to be the one listed there. A song is left alone, with the reason, unless it is in `CHECKED`, its recording is on this machine (`.cache/audio`)
  and as long as the one that was heard, and the song online plays that very file. The dry run only reads, and writes what would be stored to `--out`
  (else `.cache/publish-dry/ear`); without a runner token it doesn't ask the site and says so. It needs the voice part of the split
  (`.cache/stems/htdemucs_6s/<id>`) to place the song's words, line by line ([song-pipeline.md](song-pipeline.md), "Words by ear"); without it the chords stand in bars.
  `--words <folder>` takes them as they were placed before, `<id>.json`, and places only those that aren't in it. (Runner API 3: an older site would keep only the shift, and the page would show them wrong.)
  `--off <id>` takes them back, and the song is as it was before. `--here` puts them in `.cache/ear` for this machine's own server, and `--off <id> --here` takes them from there; with `--dry` too, neither changes anything.
- **Tabs from chords by ear** (server/cloud/earTabs.ts): a tab for a song whose chords by ear are online already. `npm run song -- tab <ear.json>… --out <folder>` makes them from the chords **as they are
  online** (`GET /api/runner/songs/<id>/ear`, its field `ear`), then, with the Worker deployed first, `npm run runner -- ear-tabs <folder> --dry` and the same without `--dry`. Only the `tab` in the song's row changes: a song whose
  chords online differ in any field from those its tab was made from is left alone, and what was stored is read again. `--off` takes the tabs back and leaves the chords.
  An older site would take them, drop the tab and say "ok": the command asks the site first (`ear` in `GET /api/runner/version`), also with `--dry`, and sends an older one nothing. A site rolled back while the tabs are online shows what it showed before: it doesn't know them.
  `ear` puts other chords in the place of these **without** the tab, and says so: make it again.
- **Words** (server/cloud/words.ts): where LRCLIB's lines belong on the recording ([song-pipeline.md](song-pipeline.md), "Words"). A song built from now on has it in its
  plays. One that is online already, whose tab's site is off, can't be built or published again: `npm run song -- words <id>…` measures it here and writes it into the
  report (it needs the voice part of the split), then, with the Worker deployed first (an older one answers 404), `npm run runner -- words <id>… --dry` and the same without `--dry` put it
  into the song's tabs online. A song that plays another recording than the one measured is left alone. `--off <id>` takes it back.
- **Sizes** (the 7 catalog songs, Nov 2026): m4a 3.4–10.1 MB, multi webm 22–36 MB, a song's PUT body 3–150 KB.

## Songs without a Mac (container/songs/)

A container image does what the Mac does, one song per start: it claims one job, works, publishes the
result and ends. Its disk goes with it; what the next job needs is in R2 and D1 ("What an earlier job
left", above). A Worker of its own starts it (worker/maker.ts, wrangler.songs.jsonc). The Mac's runner can
keep working beside it, on the same queue.

**None of this has run on Cloudflare yet.** What is proved is proved on GitHub's x86 machines against stand-ins ("Proving it", below).

**What is in the image:** Debian slim; Node with the server's code in three bundled files (no node_modules);
the aligner's Python with scripts/requirements-audio.txt; yt-dlp; an ffmpeg built with only the audio
formats an upload may have, and no network; and htdemucs-rs at a pinned commit with the weights of its
separator (MIT), fetched from where its README says, converted in the build and
checked against their sha256; and what hears chords and words (scripts/ear, scripts/requirements-ear.txt: 33 MB of networks
made into ONNX in the build, and Whisper small, 484 MB, all MIT but basic-pitch's, Apache-2.0; what runs them: scripts/ear/licences), checked the same way. Everything is pinned and nothing is installed at run time. There is no PyTorch:
the Demucs environment (scripts/requirements-demucs.txt) is needed only where Demucs does the splitting
(`FRETBOARD_SEPARATOR=demucs`). librosa's compiled functions are in the image too (container/songs/warm.py).

**The separator** is chosen when the image is built:

| | build | what it does | image, unpacked / packed | a 4-minute song |
|---|---|---|---|---|
| **mega** (the default) | nothing to say | Mega 53 alone, one pass (`-n mega5 --fast`) | 970 / 403 MB | $0.038 to $0.069 |
| kimmega | `--build-arg SEPARATOR=kimmega` | Kim's model for the vocals, then Mega 53 (`-n kimmega --fast`), as on the Mac | 1,402 / 815 MB | $0.064 to $0.117 |

Mega 53 alone costs about 57% as much and lines songs up the same in every test here. By htdemucs-rs' own test on songs with known
parts its vocals are 0.19 dB below Kim's on average, and Kim's are the better ones on 21 of the 26 songs. Nobody has compared the two by ear yet; docs/song-price.md has all that is known
about both. The Mac's setting is unchanged.

**How a start ends:**

| code | meaning |
|---|---|
| 0 | a job ended, done or failed, and the queue knows which and why. That includes one whose separator or probe the system stopped for want of memory: it is failed at once, in plain words, and nothing worse is published in its place |
| 1 | something is wrong here: no token, one that its programs could read, a site older than this runner, the queue can't be reached or told; or the site stayed away for 8 minutes at the end of a job, which was given back and counted as a try |
| 3 | nothing was queued |
| 4 | told to stop (SIGTERM): the job was given back to the queue |
| 5 | over the time or memory limit: the job is failed in the queue, in plain words |
| 6 | the job was no longer this start's (its lease ran out and another took it) |

A start that is told to stop, or is over its time, while a finished song is on its way online finishes that first, for up to five minutes.
A start that is killed outright says nothing: its lease runs out within 10 minutes and the next start
takes the job, which has three tries. The last line of its output is `@@usage {…}`: seconds, CPU seconds and peak memory, by
stage and by program, and the processor it ran on. When a job fails, the end of its own log comes before that.

**Settings** (environment; the image sets the paths itself):

| name | in the image | |
|---|---|---|
| `FRETBOARD_API` | the live site | where the queue is |
| `FRETBOARD_RUNNER_TOKEN` | – | the Worker's `RUNNER_TOKEN`; a secret, given at the start, never built in |
| `FRETBOARD_HTDEMUCS_THREADS` | 2 | the separator's threads ("What a song costs", below) |
| `FRETBOARD_JOB_MINUTES` | 180 | the time limit (a song of 22 minutes, the longest taken, would need about 130 on the slowest processor below with busy neighbours) |
| `FRETBOARD_JOB_MEMORY_MB` | 92% of what the machine has | the memory limit |
| `FRETBOARD_TAB_MAX_SEC` | 660 | the longest recording a tab is lined up with: that takes memory by the square of the length (3.0 GB at 10.8 minutes). A longer song gets its chords on the recording, its tab to read, and a line that says why the tab doesn't follow |
| `NEW_SONGS_BY_EAR` | off | `on`: this start takes songs by ear alone too ("Any song"); given by the starter from its own var |
| `FRETBOARD_EAR_MODELS`, `FRETBOARD_WORDS_MODEL`, `FRETBOARD_WORDS_THREADS` | as built, 2 | the networks that hear chords and words, and the threads for the words |
| `FRETBOARD_SEPARATOR` | as built | the separator; only the one built in has its weights |
| `FRETBOARD_KIMMEGA_FAST`, `FRETBOARD_HTDEMUCS_QUANT` | on, `f32` | its settings, as on the Mac |

**A stranger's file** is opened here by ffmpeg, Python and the separator. They run as a normal user that
can write only its work folder, in a container that ends with the job, and the runner's token stays out of their reach: no
program is started with a secret in its environment (server/proc.ts), and the runner closes its own
environment and memory to them (container/songs/private.c). It checks that at every start by trying to
read the token the way they could, and doesn't start if that works ("not starting: …" in its log, code 1). Cloudflare gives every process in a
container root's capabilities, whichever user it runs as, which would undo all of this; so the image's first step gives them up
(`setpriv`, container/songs/Dockerfile), for good. That is proved with Docker made to start it the same way, not yet on Cloudflare. So `ALLOW_UPLOADS=on` is reasonable
once no personal machine runs the queue. (The container can reach all of the Internet: it fetches recordings and tabs.)

### What starts it

`fretboard-songs` is a Worker with no address, on the site's database. Every minute it looks for a song's job nobody
works on, new or left by a container that died (its lease ran out), and wakes a Durable Object for each, up to
`SONG_BOXES`, passing over those that are at work or rest. The object starts one container for one job, looks at it once a minute, and when it ends puts what it cost in the table
`usage` under `songs:<month>` and starts the next if there is one. A song asked for waits up to a minute for its container.
Each start has a name (`FRETBOARD_RUN`), which its claim leaves on the job (`jobs.run`): that is how the object knows whether it got to one.

- **One that dies at work** costs its job one of three tries; the object rests a minute. **One that never gets to a job** (a broken image, no
  token, a site it can't reach), however long it took over that, is followed by a rest of 1, 2, 4 … 60 minutes, so it can't run up a bill;
  another image, or the token once it is set, is tried at once. **One that hangs** is stopped: over its time limit by 10 minutes, or
  no word for a whole lease and 10 minutes more. Should the object itself vanish, Cloudflare stops the container after 5 minutes.
- **When the database takes no writes**, the object keeps what its container cost and writes it later; it starts nothing until it has.
- **Vars** (wrangler.songs.jsonc): `MAKE_SONGS` (the switch), `SONG_BUDGET_USD` (50), `SONG_BOXES` (3 at once: about
  185 songs of 4 minutes in a day at the slow end of the prices below, 330 at the fast), `SONG_VCPU` / `SONG_MEM_MIB` / `SONG_DISK_MB` (4 / 4096 / 8000),
  `SONG_THREADS` (2), `SONG_MAX_MIN` (180).
- **The budget is a brake, and it fails songs.** Once the month's containers have cost it, counted with nothing taken off for what the plan
  includes, every song that waits is failed with "that's all the songs that can be made this month"; that includes songs the Mac would have
  taken. $50 is 730 to 1,330 songs of 4 minutes. **For 2,000 or 3,000 a month raise it** to the table below.
- **It is spent by the day:** a tenth of it may be gone on the 1st and a thirtieth more each day after, so that a few busy days, or
  somebody's mischief, can't end song-making until the next month. What waits beyond that isn't failed: it goes on the next day, or on the Mac.
- **It is for a calendar month (UTC); Cloudflare's invoice runs from the day the plan was taken.** One invoice can hold the end of one
  budget and the start of the next. Set a budget alert in Cloudflare's billing page too: it only sends mail, but it counts everything.
- **To stop it:** `MAKE_SONGS` to `off` and deploy again. What waits stays in the queue, for the Mac or for later.

### Switching it on

1. `npm run cf:migrate`, then the site's deploy (`npm run cf:deploy`, or `cf:deploy:video` once videos are on). In that order:
   the deploys stop with words when the live database lacks a migration, and a runner doesn't start on a site older than itself.
   Then stop the Mac's runner and start it again from the new code: the old one goes on working, but takes away the recipe of every song it publishes.
2. Once, on the machine that has data/songs: `npm run runner -- publish --all`, so that every song's
   recipe is online. A song that was built later online is left alone and named at the end (another machine or checkout made it: publish it from
   there; `--force` replaces it). Until then a request to change an older song fails and says so.
3. Workers Paid. Then the image, best on an x86 Linux machine (an Apple one would emulate it, slowly):
   ```
   docker build --platform linux/amd64 -f container/songs/Dockerfile -t fretboard-songs:1 .
   npx wrangler containers push fretboard-songs:1
   docker image inspect --format '{{join .RepoDigests "\n"}}' registry.cloudflare.com/6608a96807afc7d585dc4e86c4b84449/fretboard-songs:1
   # put that @sha256:… into wrangler.songs.jsonc (containers → images → songs; the zeros there never deploy), and choose SONG_BUDGET_USD
   npx wrangler deploy --dry-run -c wrangler.songs.jsonc
   npm run cf:deploy:songs
   npx wrangler secret put RUNNER_TOKEN -c wrangler.songs.jsonc      # the site's own; until it is there nothing starts, then the next minute does
   ```
4. Ask for one song, and read the container's log. "not starting" there means that Cloudflare's root capabilities were not given up as they are in
   the proof ("A stranger's file", above): no song is made until they are. The `@@usage` line names the processor and settles the price. Ask for one
   that has to be found on the web too: whether the recording's site answers a Cloudflare address is not known.
5. Stop the Mac's runner.

### What a song costs

Cloudflare bills a container's CPU as it is used ($0.00002 per vCPU-second), its memory and disk for all the
time it runs ($0.0000025 per GiB-second, $0.00000007 per GB-second). Nearly all of a song is the split: 93 to 97% of its CPU
seconds. **So: Mega 53 alone, 4 vCPU, 4 GiB, 8 GB of disk, and 2 threads for the separator.**

- **Fewer threads than vCPUs.** A vCPU is usually half a core. Two threads on the halves of one core take
  1.65 times the CPU seconds for the same work, and four threads on four vCPUs 1.8 times what two do, to finish
  no sooner. A vCPU that waits costs nothing.
- **Whether the other half of each core is quiet isn't ours to choose.** With 4 vCPUs and 2 threads the system can give each a core of its own, but
  a neighbour's container may be on the other half. So a price here is a range: each thread with a core to itself, and with every core shared.
- **Memory:** a 4-minute song holds 1.5 GB at most, one of 10.8 minutes 3.0 GB (its tab), and a 19-minute one 2.1 GB outside the separator, which itself
  grows by about 25 MB a minute (1.1 GB at 10.8). 3 GiB would save 5% and stop at 10 minutes.
- **Not one vCPU.** The CPU seconds are the same, but the memory is held twice as long: about 0.7 of a cent more a song.

A 4-minute song, a whole job of that size (the split measured on 240 s, the rest on whole jobs):

| processor | Mega 53 alone: CPU seconds, time, price | kimmega: the same |
|---|---|---|
| AMD Zen 5 (EPYC 9V45) | 620 to 840, 6 to 8 min, $0.016 to $0.022 | 1,200 to 1,440, 11 to 13 min, $0.031 to $0.037 |
| Intel Granite Rapids (6975P-C) | 810, 7 min, $0.021 | 1,430, 12 min, $0.037 |
| **AMD Zen 4** (EPYC 9V74), a core to each thread | **1,470, 13 min, $0.038** | 2,510, 21 min, $0.064 |
| **the same, every core shared** | **2,700, 23 min, $0.069** | 4,610, 39 min, $0.117 |
| AMD Zen 3 (EPYC 7763), a core to each thread | 1,560, 13 min, $0.040 | 2,910, 25 min, $0.074 |

Cloudflare doesn't say which of these a container gets. Its latest servers are Zen 5 and Zen 4, so count on **3.8 to 6.9 cents a song**, and 2 if it is Zen 5 with quiet
neighbours. Measured as whole jobs of 236 s: Granite Rapids both ways one after the other on one machine ($0.0204 and $0.0359), and Zen 4 with the two threads
held to one core ($0.060).

**A song by ear alone** has nothing to line up, and two steps of its own instead. Measured on an M1 Pro, alone and niced, not yet on x86:

| | CPU seconds | time | memory at most |
|---|---|---|---|
| hearing the chords, 11 songs of 3 to 6 minutes | 22 to 40 | 14 to 32 s | 1.1 to 1.4 GB |
| the same, 19 minutes | 103 | 62 s | 1.9 GB |
| the tab's rhythm, 11 songs of 3 to 6 minutes | 5 to 11 | 3 to 6 s | 0.3 to 0.5 GB |
| hearing the words, 3:17, 2 threads | 193 | 89 s | 1.3 GB |
| the same, 4 threads | 314 | 73 s | 1.2 GB |
| hearing Hindi words, 3:54, 2 threads | about 470 | 236 s | 1.4 GB |
| placing the words, 4 and 12 versions of them | | 3 and 8 s | |

One after the other, so the separator's memory stays the highest up to 4 minutes, and 4 GiB is enough. For 4 minutes that is about 260 CPU seconds on that machine, and about 500 for a song in Hindi. **Guessed** for a container, whose processor may take once to two and a half
times as many: 0.7 to 1.7 cents more, so **4.5 to 8.6 cents a song** with Mega 53 alone, where one with a sheet or a tab is 3.8 to 6.9; in Hindi 5.1 to 10.1. Nearly all of the difference is the words; the tab is under a tenth of a cent of it.
The image grows by roughly 0.8 GB unpacked (added up from its parts, not measured).

**A month, everything in it** (4-minute songs, Zen 4, own cores to shared cores; $5 plan included, less the $0.73 of use it includes, which videos share):

| | 1,000 songs | 2,000 | 3,000 |
|---|---|---|---|
| **Mega 53 alone:** containers and plan | $42 to $73 | $79 to $142 | $117 to $211 |
| one song in 20 made twice | $2 to $3 | $4 to $7 | $6 to $10 |
| the object that watches a container | $0 | $0 | $0 to $12.50 |
| R2, the first month / after a year | $0.50 / $8 | $1 / $15 | $2 / $23 |
| **together, the first month** | **$44 to $77** | **$84 to $150** | **$124 to $235** |
| **together, after a year** | **$51 to $84** | **$98 to $164** | **$145 to $257** |
| *kimmega: containers and plan* | *$68 to $121* | *$131 to $238* | *$195 to $355* |
| *kimmega, together, the first month* | *$72 to $128* | *$139 to $263* | *$219 to $387* |

- **R2** keeps every song: 25 to 45 MB each, taken as 35, at $0.0185 per GB a month (new subscriptions from 1 January 2027; $0.015 before) after 10 GB free. It adds up month after month for
  as long as the songs stay; the other lines don't.
- **The object** is in memory (128 MB) as long as its container runs. The plan includes 400,000 GB-seconds a month, which videos share; a use beyond
  that is rounded up to a whole million, $12.50. At the slow end that begins at about 2,240 songs of 4 minutes a month, with kimmega at about 1,330.
- **Length matters as much as anything:** the 11 songs in data/songs average 269 s, which is 12% more than these figures for the containers.
- **A changed song, or one that failed late, costs a whole split again.** The stems aren't kept: the six files
  would make what a song stores two to three times as big.
- A song that is refused before its split (no recording, no sheet that fits) costs under a cent.

A recording over about 15 minutes makes a mixer file of more than 100 MB, more than one upload may be: the
song is published without the mixer, and asking for its split is refused before any is made.

### Proving it

.github/workflows/song-box.yml builds the image on x86 and runs container/songs/test/prove.ts in it: made-up songs, synthesised
there with known chord times; this Worker's own code as the queue; stand-ins for the tab sites and the recordings' sites; and a Docker network
that reaches nothing else. A push to `song-box` runs, each on a machine of its own:

| | what it shows |
|---|---|
| song | an upload becomes a published song whose chords and tab are where they were played; a split alone; a changed tab; a refused sheet |
| killed | worker/maker.ts starts the container by itself; `kill -9` in the middle of the split; a second start once the lease has run out, which finishes the job |
| sources | the recording found by search and by link, through the image's own yt-dlp: Opus in WebM, m4a whole and fragmented, mp3, and HLS as MPEG-TS, fMP4 and mp3 |
| ear | a song by its names alone: left alone by a container that isn't told to take it; then found, heard and published, its chords against what was played, and no tab site asked. **Added since; passed on 2027-01-01, before the tab's listener was put into the image** |
| outage | the site gone twice for 75 s while the result is sent: done all the same, on the first try |
| stop | told to stop; over its time and its memory limit; out of the machine's memory; an older site; the token out of reach, also when started with root's capabilities, as Cloudflare does |
| long | 19 minutes in 4 GiB (sources, outage and long use known parts in the separator's place, to stay under an hour) |

The run behind this page: [all six passed](https://github.com/iiviie/fretboard/actions/runs/52075652570). `[cost]` in the commit message measures whole jobs, `[score]` six more songs under both separators, and `[listen]` leaves a page to hear them beside each other
(the artifact `two-separators` of the run).

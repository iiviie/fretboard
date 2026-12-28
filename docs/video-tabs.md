# Tabs from a video

Someone drops a guitar video on the page and gets its tab, with the video playing above it. Nothing
in this needs a personal machine. This file is the contract between the page (`src/`), the Worker
(`worker/`) and the reader (the container image that turns a video into notes).

```
browser ── PUT the file ──► Worker ──► R2 fretboard-uploads (private)        D1 jobs (kind 'video')
   ▲                          │ starts                                              ▲
   │ polls the job            ▼                                                     │ claim, progress, finish
   └────────────────── Durable Object VideoReader ──► container `video-reader` ─────┘ (the runner's API)
```

- **The reader speaks the runner's API** (`/api/runner/*`, docs/deploy.md): it claims a job, fetches the
  upload, reports progress, puts the result and finishes. So it runs in a Cloudflare Container, on any
  Linux machine or on a laptop, unchanged; the Durable Object only starts it when a job is waiting,
  and it exits when nothing has been queued for 20 s (memory is billed while it runs).
- **The video is never shown to anyone and never kept**: it is deleted when the job ends (whichever way
  it ends), or by the daily sweep, which also looks through the bucket itself: nothing outlives two days.
  The tab stays under its link for 180 days (R2, `tabs/<id>.json`; a D1 row can't hold 2 MB), a failed
  job's words for 14. The page plays the visitor's own copy (the `File` they dropped, kept in the browser's
  own storage so a reload still has it). Someone opening the link without the file sees and hears the
  tab with the synth, and may drop the same video in.
- **Who may remove a tab for as long as it's there: whoever holds its key.** The page makes 32 random bytes (64 hex
  characters) for each video it sends and says them in the header `X-Video-Key`; the video's `:id` is the first 32 hex
  characters of the SHA-256 of that text. So the page knows the id before the upload has ended, the link gives
  nothing away about the key, and the server has nothing more to store. The human check's session lasts 12 hours at
  most, a tab 180 days: the key is what a visitor who isn't signed in has the next day.

## Routes (all behind the existing human check)

| route | |
| --- | --- |
| `POST /api/videos?name=<file name>&seconds=<length>&alone=1[&tuning=<text>][&capo=<fret>]` | body = the file (`video/*`, Content-Length required, at most `VIDEO_MAX_MB`, 95). `alone=1`: one guitar and nothing else (a lesson): the splitter is skipped. `tuning` and `capo`: only when the person said them ("The tuning and the capo" below). Checks, in this order: videos on (`ALLOW_VIDEOS=on`), type, size, length (3 s to `VIDEO_MAX_SEC`, 180), what was said of the strings, the session's day (`VIDEOS_PER_DAY`, 5), the address's day (`VIDEOS_PER_DAY_ADDRESS`, 15), everyone's day (`VIDEOS_PER_DAY_ALL`, 300), the month's budget, the uploads on their way (2 at once from a session, 4 from an address, 40 from everyone), the queue (40 waiting or being read). Once stored, its first bytes must be a video's (400 otherwise). `202 { id, state: 'queued', … }` = the job view. With a key (the page always sends one; without, the id is random): one already queued or read under it is answered with its own job view, not taken twice (whatever today's limits say), and one still arriving under it is given up for this one: the one given up, or stopped, is answered 409 |
| `GET /api/videos/:id` | the job view; when done, with `tab` (below). 404 in plain words when unknown, or not all here yet. With the key, `mine` is true |
| `DELETE /api/videos/:id` | whoever sends its key, the asking session or the signed-in owner of it (or an admin): removes the tab and the upload, also while it waits, is being read, or is still arriving (then it's never queued); once queued it still counts toward the day. 403 in plain words for anyone else |
| `GET /api/me` | gains `videos: { on, maxMb, maxSec, left, why? }` (`left`: how many this session may still send today; 0 also when nobody's can be taken now: `why` says it in plain words, the same a POST would answer) |

**A day's count** is of the videos that got in the line or are on their way. One that never got there (cut off, stopped
on its way, no video at all) counts too from the third on, for its session and its address, not for everyone: a bad
connection isn't punished, and holding places with uploads that never end has an end. An upload has 20 minutes; its
place is free the moment it is cut off, which the Worker sees to also after the sender has gone (`ctx.waitUntil`).
Addresses are kept as a keyed hash of the address and the day, and removed after two days.

`:id` is 32 hex characters (128 bits) nobody can guess: the link is the permission to look. It is a new column of its own,
not the job's id.

Job view: `{ id, state: 'queued'|'running'|'done'|'failed', name, seconds, alone, tuning?, capo?, position, progress (0..1),
text, createdAt, startedAt?, endedAt?, error?, mine, tab? }`. `tuning`, `capo`: as they were said, not as the tab has them. `mine`: whoever looks may remove it. `text` and `error` are plain words for the page.

## The tuning and the capo

Knowing the tuning is worth far more than guessing it: on lessons in standard tuning whose notes were moved to eight other tunings, .95
of the notes came out on the right string and fret when it was said, .25 when it was taken for standard (video2tab, branch `tunings`;
no clip of a guitar really tuned so was measured). So the page asks, and nobody has to answer.

- **Nobody said: neither is there**, in the address, in the job or in the reader's request. The reader then looks for itself.
  "Standard" and a capo of 0 ("there is none") are something said too. One may be said without the other.
- **`tuning`** is a name (`standard`, `half a step down`, `a whole step down`, `drop D`, `drop C sharp`, `drop C`, `open G`,
  `open D`, `DADGAD`) or six notes, the lowest string first, at most 60 characters: "C G D G A D", "cgdgad", "Eb Ab Db Gb Bb Eb".
  Each string is taken the shortest way to its note, from 7 semitones under standard to 4 over it, none lower than the one before it.
  **`capo`** is a whole number from 0 to 11. Anything else is a 400 in plain words, before a byte is stored or counted.
- **What is kept is the name, or the six notes spelled plainly, never the text as it was typed**: `src/lib/strung.ts`, asked by the
  page and again by the Worker. It follows the reader's own check (video2tab, `strung.py`) rule by rule;
  `src/lib/fixtures/tuningsSaid.json` is what that one makes of 98 texts. Whoever changes the one changes the other.
- **Where: in the job's `request`**, which stays as long as the tab does. No column of its own, so no migration.
- **A reader from before this leaves both alone** and hands in a tab in standard tuning. The page sees that the tab isn't in
  the tuning that was said, and says so: "you said drop D, capo 2, but it was read without knowing that".
  So the image that goes live is built from a reader that knows both: else the page asks for nothing.
- **Changed after the line broke**, it goes under a new key: the video may have arrived as it was said before, and under its old key
  that one would be the answer. That one is taken back.
- **To try another tuning the video is sent again**, as a new one with its own link: our copy is gone once it's read. It counts toward the day.

## The runner's API, added

- `POST /api/runner/claim?kinds=video` claims only those kinds. Without `kinds` it claims `request` and
  `stems` only, so a runner from before never gets a video.
- The claim's `request` for a video: `{ upload: <token>, alone: boolean, seconds: number, maxSec: number, tuning?: string, capo?: number }`.
  `seconds` is what the page said: the reader measures the file itself and refuses one over `maxSec`.
- `GET` and `DELETE /api/runner/uploads/<token>` as for audio. (There is no need to delete: finishing does.)
- `progress`: only `progress` and `text` of the view are kept. A video read for more than 15 minutes is
  ended there: 409, and the reader goes on to the next.
- `finish` with `state: 'done'` takes `tab` (at most 2 MB) and `cost: { cpuSec, wallSec, memGb }` beside `view`;
  with `failed`, `view.error` is what the page shows. A reader that found no notes finishes as `failed`, and says so; a `tab` without any is taken as that, with the Worker's words. The Worker checks the shape of `tab` (400 with what is
  wrong; the job goes on), stores it, deletes the upload and adds the cost to the month.
- **The cost is not taken on trust.** The time is the Worker's own, from claim to finish; `cpuSec` counts up to
  every core busy all that time, as exactly that when it is missing or 0, and as a quarter of it when it is less (the
  log says so: a wrong reader, or a share to set again in `worker/budget.ts`); `memGb` counts only from a
  reader started by hand (a container is as big as it was started).
- A video is tried twice, not three times (each try costs money). The second try waits behind the videos already there:
  one that kills its container must not hold up the others.

**The container** gets `FRETBOARD_API` and `FRETBOARD_RUNNER_TOKEN` in its environment and nothing else. The
token is a pass, not the runner's: signed with it, good for 12 hours, for claiming videos and for the ones this
reader claimed; everything else answers 403 or 404. It opens strangers' files, so it must not hold a key to the
catalog. In the pass's last hour `claim` answers 204, so the reader leaves and a fresh one is started.
The reader sends a `User-Agent` of its own: Cloudflare's browser check turns away some HTTP libraries' default.

## The result, `tab`

```jsonc
{ "version": 1,
  "seconds": 37.2,
  "tuning": [40, 45, 50, 55, 59, 64],       // MIDI, low string first
  "tuningName": "standard",                 // or "drop D", "half a step down", …; "otherwise" for one without a name
  "capo": 2,                                // only when a person said that one sits there, or a tab in the picture shows it; frets are counted from the nut
  "frets": "sure",                          // sure | partly | unsure | sound: how far the strings and frets can be trusted
  "fretsWords": "…",                        // the same in plain words, at most 1,000 characters
  "expect": 0.86,                           // 0..1, how good the reader expects its notes to be; may be missing
  "bpm": null,                              // a steady tempo when one was found, else null
  "beats": [],                              // seconds of the beats, when found; bar lines are drawn only from these
  "guitars": [""],                          // names of the parts; one empty name for a single guitar
  "notes": [ { "t": 1.234, "off": 1.61, "string": 0, "fret": 7, "midi": 47, "how": "pick", "conf": 0.93, "g": 0 } ] }
```

`string`: 0 = low E, as in `ScoreNote`. `how`: pick | hammer | pull | slide | bend | tap; a bend has `peak`
(MIDI). Notes are sorted by `t`. Times are seconds in the video.
`vibrato`: `true` when the pitch swings while the note sounds, beside any `how`; the key is left out otherwise, which doesn't mean
there is none: a small one isn't found. The tape draws the note's line in waves, the text writes `7~`.

**A doubt about the tuning** is a sentence of `fretsWords` with the word "tuned", "tuning" or "capo" in it: that is how the page knows
it (`tuningDoubt` in `src/lib/videoTab.ts`; the reader's sentences, word for word, are in its test). One such sentence is no doubt: "It
is written for a capo at fret 2 …", which says what a tab printed in the picture shows.

**A tab printed in the picture** is read too, when it fits the notes that are heard: tuning and capo come from it unless a person said
them, and strings and frets where the neck can't be read. `fretsWords` says so.

## Money

Containers have no hard spending limit at Cloudflare, so the app has its own: table `usage (month, cpu_sec,
gb_sec, disk_gb_sec, jobs)`. `VIDEO_BUDGET_USD` (default 5, on top of the plan) is the most a month may cost
beyond what the plan includes, by the prices in `worker/budget.ts` (0.000020 $ per vCPU-second after 375
vCPU-minutes, 0.0000025 $ per GiB-second after 25 GiB-hours, 0.00000007 $ per GB-second of disk after 200
GB-hours). A job is taken only when the month so far plus the waiting jobs at the recent average (per second of
video, over the last 30 that got a tab, by the length the reader measured: it replaces the sender's in the job view
too) fits; else `429` "that's all the videos this month · it starts again on
the 1st". Once the month has cost its budget no container is given work, and what still waits is told the same.
The time a container spends starting, waiting or dying is charged too, by the Durable Object that ran it.
So the budget can be passed only by what is being read at that moment: at most about 0.10 $ a container.
(Requests, storage and traffic aren't counted: at this size they stay within what the plan includes.)
Shown to admins: `GET /api/videos/usage` `{ month, jobs, cpuSec, gbSec, diskGbSec, usd, budgetUsd, usdPerVideo,
secondsLeft, waiting, months }`.

## The page

`#/video` sends one and lists the ones this browser has sent; `#/video/<id>` plays one. Code:
`src/components/VideoPage.tsx`, `VideoTabPage.tsx`, `VideoTape.tsx`, `VideoNav.tsx` (the word in the app bar);
`src/lib/videos.ts` (the routes above, the upload, the keys, the list), `videoFiles.ts`, `videoDeck.ts`, `videoTab.ts`; looks in `src/video.css`.

- **The length is read in the browser** before anything is sent, and a file that is too long, too big or can't be
  played there is refused with the reason. "Is it only a guitar?" starts at no: that works for any video.
- **"standard tuning, no capo"** is one quiet line under it. Its two words are lists (the browser's own, laid over the word unseen,
  so a phone opens them its way), grey until something was said, lit from then on. "another…" opens a field for the six strings;
  what is wrong with it is said when it is left, and before anything goes up. Nothing of it is remembered for the next video.
- **A doubt about the tuning** comes first over the tab, whole. Under it "say the tuning and read it again" takes the same file back
  to the page that sends, with what was said the first time; without the file on this device: "put the video in again to say its tuning".
- **The upload goes on while other pages of the app are open**; closing the tab stops it (the browser asks first).
  The app bar says how it goes on every other page and at every width ("video 42%", "video stopped", "video ready" till
  that tab has been opened), and asks about the videos still being read while it's there.
- **Stopped, cut off, refused.** "stop" also sends DELETE with the key: the last byte may have arrived. After a lost
  connection the next try has the same key and asks for the id first, so nothing is sent or read twice. After a refusal
  the next try is a new video. From its last byte on a video is in the list, so closing the page then loses nothing.
- **A video leaves the list only when the server says it's gone** (200 or 404 to a DELETE, 404 to a GET); any other
  answer is shown in its row.
- **Kept in the browser**: the ids with their keys (localStorage, 30), and the files (IndexedDB, 8 and 500 MB at most, the oldest go
  first). A file chosen again must be as long as the tab's video, within a second.
- **The tape follows the picture**, not the other way round: the time of the picture on screen
  (`requestVideoFrameCallback`, else `currentTime`), smoothed, and drawn 1.5 screen frames ahead, because that is how
  much later than the video a page's own drawing shows (measured off screenshots in Chrome and Safari). Only one
  layer's transform changes per frame, a second one when there are beats.
- A loop turns back only when play runs over its end; a jump past it plays on from there, as on the songs' pages.
- **One screen, whatever the window**: two rows of controls on a phone, the tape never under the 146 px its strings
  need. Windows under about 300 px on their side, or 460 px upright, scroll.
- A tuning that isn't the usual one, and a capo, are named first in the quiet line ("tuning: drop D, capo 2 · frets counted from the nut"). A tab without notes is said to have none.
- A strike is every note within 0.05 s of its first, each on its own string: they stand in one column.
- Without the file the app's plucked synth plays; with it, "hear: synth" plays the notes in place of the video's
  sound, to check the tab by ear.
- Saved as text (six lines a system, spaced by time), as MIDI (a track a guitar, a channel a string, times as in the
  video) and as the JSON above with a `name`.

## Without Containers

The Durable Object and the container binding exist only when the account has Workers Paid. Without them the
Worker deploys and works as before (`wrangler.jsonc`), `ALLOW_VIDEOS` stays off and the page doesn't mention
videos. With it: `wrangler.video.jsonc`, docs/deploy.md "Tabs from videos". A reader
started by hand (`docker run … video-reader`) can serve the same queue for tests.

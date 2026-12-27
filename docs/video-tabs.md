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
- **The video is never shown to anyone and never kept**: it is deleted when the job ends, or by the
  daily sweep. The page plays the visitor's own copy (the `File` they dropped, kept in the browser's
  own storage so a reload still has it). Someone opening the link without the file sees and hears the
  tab with the synth, and may drop the same video in.

## Routes (all behind the existing human check)

| route | |
| --- | --- |
| `POST /api/videos?name=<file name>&seconds=<length>&alone=1` | body = the file (`video/*`, Content-Length required, at most `VIDEO_MAX_MB`, 95). `alone=1`: one guitar and nothing else (a lesson): the splitter is skipped. Checks, in this order: videos on (`ALLOW_VIDEOS=on`), type, size, length (3 s to `VIDEO_MAX_SEC`, 180), the session's day (`VIDEOS_PER_DAY`, 5), the month's budget, the queue (40 waiting). `202 { id, state: 'queued', … }` = the job view |
| `GET /api/videos/:id` | the job view; when done, with `tab` (below). 404 in plain words when unknown |
| `DELETE /api/videos/:id` | the asking session or the signed-in owner of it: removes the tab and the upload |
| `GET /api/me` | gains `videos: { on, maxMb, maxSec, left }` (`left`: how many this session may still send today) |

`:id` is 32 random hex characters (128 bits): the link is the permission. It is a new column of its own,
not the job's id.

Job view: `{ id, state: 'queued'|'running'|'done'|'failed', name, seconds, alone, position, progress (0..1),
text, createdAt, startedAt?, endedAt?, error?, tab? }`. `text` and `error` are plain words for the page.

## The runner's API, added

- `POST /api/runner/claim?kinds=video` claims only those kinds. Without `kinds` it claims `request` and
  `stems` only, so a runner from before never gets a video.
- The claim's `request` for a video: `{ upload: <token>, alone: boolean, seconds: number, maxSec: number }`.
- `GET` and `DELETE /api/runner/uploads/<token>` as for audio.
- `finish` with `state: 'done'` takes `tab` (at most 2 MB) and `cost: { cpuSec, wallSec, memGb }` beside `view`.
  The Worker checks the shape of `tab`, stores it, deletes the upload and adds the cost to the month.

## The result, `tab`

```jsonc
{ "version": 1,
  "seconds": 37.2,
  "tuning": [40, 45, 50, 55, 59, 64],       // MIDI, low string first
  "tuningName": "standard",                 // or "drop D", "a semitone down", …
  "frets": "sure",                          // sure | partly | unsure | sound: how far the strings and frets can be trusted
  "fretsWords": "…",                        // the same in plain words
  "expect": 0.86,                           // 0..1, how good the reader expects its notes to be; may be missing
  "bpm": null,                              // a steady tempo when one was found, else null
  "beats": [],                              // seconds of the beats, when found; bar lines are drawn only from these
  "guitars": [""],                          // names of the parts; one empty name for a single guitar
  "notes": [ { "t": 1.234, "off": 1.61, "string": 0, "fret": 7, "midi": 47, "how": "pick", "conf": 0.93, "g": 0 } ] }
```

`string`: 0 = low E, as in `ScoreNote`. `how`: pick | hammer | pull | slide | bend | tap; a bend has `peak`
(MIDI). Notes are sorted by `t`. Times are seconds in the video.

## Money

Containers have no hard spending limit at Cloudflare, so the app has its own: table `usage (month, cpu_sec,
gb_sec, jobs)`. `VIDEO_BUDGET_USD` (default 5, on top of the plan) is the most a month may cost beyond what
the plan includes, by the prices in `worker/budget.ts` (0.000020 $ per vCPU-second after 375 vCPU-minutes,
0.0000025 $ per GiB-second after 25 GiB-hours). A job is taken only when the month so far plus the waiting
jobs at the recent average fits; else `429` "that's all the videos this month · it starts again on the 1st".
Shown to admins: `GET /api/videos/usage`.

## Without Containers

The Durable Object and the container binding exist only when the account has Workers Paid. Without them the
Worker deploys and works as before, `ALLOW_VIDEOS` stays off and the page doesn't mention videos. A reader
started by hand (`docker run … video-reader`) can serve the same queue for tests.
